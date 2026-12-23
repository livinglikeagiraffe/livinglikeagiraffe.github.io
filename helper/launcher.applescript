-- bootstrap.sh runs in the background so this window keeps drawing. Its stdout
-- carries one line per stage for the user; stderr is kept for the failure alert.
-- mode "open" finishes by opening the studio with the pairing key. "start" comes
-- from a studio tab that is already paired, so it only turns the helper on, and
-- "pair" also approves the code of a tab that is not.
on startHelper(mode, code)
  set resources to (POSIX path of (path to me)) & "Contents/Resources/"
  set work to ""
  set job to ""
  try
    set progress total steps to -1
    if mode is not "open" then
      set progress description to "도우미를 켜는 중입니다"
    else
      set progress description to "도우미를 준비하는 중입니다"
    end if
    set progress additional description to "처음에는 몇 분 걸릴 수 있어요. 끝나면 스튜디오가 저절로 열립니다."
    set work to do shell script "mktemp -d \"${TMPDIR:-/tmp}/giraffe-studio.XXXXXXXX\""
    set stageFile to quoted form of (work & "/stage")
    set errorFile to quoted form of (work & "/error")
    set exitFile to quoted form of (work & "/exit")
    -- Job control gives the install its own process group, so Stop ends all of it.
    set job to do shell script "set -m; (" & quoted form of (resources & "bootstrap.sh") & " " & mode & " " & quoted form of code & " >" & stageFile & " 2>" & errorFile & "; echo $? >" & exitFile & ") </dev/null >/dev/null 2>&1 & echo $!"
    set finished to ""
    repeat 3600 times
      delay 0.5
      set finished to do shell script "cat " & exitFile & " 2>/dev/null || true"
      if finished is not "" then exit repeat
      set stage to do shell script "tail -n 1 " & stageFile & " 2>/dev/null || true"
      if stage is not "" then set progress additional description to stage
    end repeat
    if finished is "" then
      do shell script "kill -TERM -- -" & job & " 2>/dev/null || true"
      error "준비가 30분 안에 끝나지 않았습니다. 인터넷 연결을 확인하고 도우미를 다시 열어 주세요."
    end if
    if finished is not "0" then error (do shell script "tr '\\r' '\\n' <" & errorFile & " | grep . | tail -n 1")
    do shell script "rm -rf " & quoted form of work
  on error messageText number errorNumber
    if errorNumber is -128 and job is not "" then do shell script "kill -TERM -- -" & job & " 2>/dev/null || true"
    if work is not "" then do shell script "rm -rf " & quoted form of work
    if errorNumber is not -128 then display alert "도우미를 준비하지 못했습니다" message messageText as critical
  end try
end startHelper

on run
  startHelper("open", "")
end run

on open location requestedURL
  if requestedURL is "giraffe-studio://open" or requestedURL is "giraffe-studio://open/" then startHelper("open", "")
  if requestedURL is "giraffe-studio://start" or requestedURL is "giraffe-studio://start/" then startHelper("start", "")
  -- bootstrap.sh accepts nothing but a code here.
  if requestedURL starts with "giraffe-studio://pair/" then startHelper("pair", text 23 thru -1 of (requestedURL & " "))
end open location

import { api, app, session } from '../ui.js'
import {
  Brand,
  Button,
  Callout,
  Dialog,
  EmptyState,
  Field,
  TextInput,
  el,
} from '../ds/index.js'

// Who may use the studio: the sign-in page, and the dialog that asks for the
// key again when a session ends in the middle of work.

function keyForm(label, onLogin) {
  const error = el('div', { class: 'sign-in__error' })
  const submit = Button({
    label,
    type: 'submit',
    variant: 'primary',
    size: 'lg',
    wide: true,
  })
  const form = el(
    'form',
    { class: 'sign-in__fields' },
    Field({
      label: '관리자 키',
      control: TextInput({
        label: '관리자 키',
        name: 'key',
        type: 'password',
        autocomplete: 'current-password',
        required: true,
        size: 'lg',
      }),
    }),
    error,
    submit,
  )
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (submit.disabled) return
    submit.disabled = true
    try {
      await api('login', 'POST', { key: new FormData(form).get('key') })
      form.reset()
      await onLogin()
    } catch (err) {
      error.replaceChildren(
        Callout({
          tone: 'danger',
          live: true,
          message:
            err.status === 403 ? '관리자 키가 맞지 않습니다.' : err.message,
        }),
      )
    } finally {
      submit.disabled = false
    }
  }
  return form
}

export function showLogin(onLogin) {
  const form = keyForm('스튜디오 열기', onLogin)
  app.replaceChildren(
    el(
      'section',
      { class: 'sign-in' },
      el(
        'div',
        { class: 'sign-in__column' },
        el('h1', {}, Brand({ product: '스튜디오' })),
        form,
      ),
    ),
  )
  form.querySelector('input').focus()
}

/**
 * The helper hands its key over in a new tab. Someone already editing in
 * another tab is returned to it; a browser that keeps this tab open says so.
 */
export function showConnected(onOpen) {
  app.replaceChildren(
    el(
      'section',
      { class: 'sign-in' },
      EmptyState({
        size: 'lg',
        icon: 'check-circle',
        title: '도우미를 연결했습니다',
        description:
          '작업하던 스튜디오 탭으로 돌아가세요. 이 탭은 닫아도 됩니다.',
        actions: [
          Button({ label: '이 탭에서 스튜디오 열기', onClick: onOpen }),
        ],
      }),
    ),
  )
  window.close()
}

/**
 * The one place that asks for the key again. Whatever was asked for meanwhile
 * waits for the answer and then goes on. Returns the function that asks;
 * it resolves to whether the operator signed in.
 */
export function keepSession(draft, { onChange, onSignedIn } = {}) {
  let asking = null
  function signIn() {
    asking ??= new Promise((resolve) => {
      let done = false
      const saving = draft?.saveState === 'unauthorized'
      const form = keyForm(saving ? '로그인하고 저장' : '로그인', () => {
        done = true
        dialog.close()
      })
      const dialog = Dialog({
        title: '다시 로그인',
        description: saving
          ? draft.saveError
          : '로그인이 만료되었습니다. 다시 로그인하면 하던 일이 이어집니다.',
        size: 'sm',
        children: [form],
        onClose() {
          asking = null
          resolve(done)
          if (done) onSignedIn?.()
        },
      })
      dialog.open()
      form.querySelector('input').focus()
    })
    return asking
  }
  session.host(signIn)
  if (!draft) return signIn
  session.subscribe(() => {
    onChange()
    if (!session.ended && draft.saveState === 'unauthorized')
      draft.flush().catch(() => {})
  })
  return signIn
}

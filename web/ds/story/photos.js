import posts from './posts.json'

export function storyPhotos(page) {
  const keys =
    (page.sourceRoom || page.room) === 'sauna'
      ? ['sauna-bts', 'sauna-intro']
      : ['sports-photos', 'sports-intro']
  return keys
    .flatMap((key) => posts[key].media)
    .filter((m) => m.type === 'image')
}

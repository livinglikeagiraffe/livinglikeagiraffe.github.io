import { clayDefaults } from '../../clay-field.js'
import * as ops from '../edit-ops.js'

// 월드 공통 설정: values every room, piece of furniture and character
// follows until its own editor replaces them.

export function worldCommands({ edit }) {
  return Object.freeze({
    /** `scope`: 'world' (rooms), 'objects' (furniture) or 'characters'. */
    setClayDefault: (scope, settings, temporary) =>
      edit((d) => {
        // Older drafts kept one value for every scope; split it first.
        d.defaults ??= {}
        d.defaults.clay = { ...clayDefaults(d) }
        ops.setDefault(d, 'clay', scope, { ...settings })
      }, temporary),
    /** One object's own clay; null follows its scope again. */
    setClay: (id, settings, temporary) =>
      edit((d) => ops.setClay(d, id, settings), temporary),
    setClayMotion: (settings, temporary) =>
      edit((d) => ops.setDefault(d, 'clayMotion', null, settings), temporary),
    setCharacterDefault: (key, value, temporary) =>
      edit((d) => ops.setDefault(d, 'character', key, value), temporary),
  })
}

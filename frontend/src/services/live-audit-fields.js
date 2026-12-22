import { cloneDeep, isEqual } from 'lodash'

// Keep in-progress edits and apply published values to the remaining fields.
export function applyPublishedFields(form, previous, published) {
  for (const [field, value] of Object.entries(published)) {
    if ((!Object.hasOwn(previous, field) || isEqual(form[field], previous[field])) &&
        !isEqual(form[field], value)) {
      form[field] = cloneDeep(value)
    }
  }
  return cloneDeep(published)
}

export function changedAuditFields(form, published) {
  return cloneDeep(Object.fromEntries(Object.entries(form)
    .filter(([field, value]) => !isEqual(value, published[field]))))
}

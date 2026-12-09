import { describe, expect, it } from 'vitest'
import { foldHanScript } from './han-script'

describe('foldHanScript', () => {
  it('folds a traditional character to the simplified character it is written as', () => {
    expect(foldHanScript('心太軟')).toBe('心太软')
  })

  it('keeps a character that becomes more than one simplified character as it was written', () => {
    expect(foldHanScript('乾隆')).toBe('乾隆')
  })
})

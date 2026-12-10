import { describe, expect, it } from 'vitest'
import { foldersBelow, pathBelow, readNamedTitle, videoScanPath } from './scan-path'

describe('named titles', () => {
  it('drops a bracketed year, whichever century, and keeps anything else in brackets', () => {
    expect(readNamedTitle('Pride and Prejudice (1853)').title).toBe('Pride and Prejudice')
    expect(readNamedTitle('Album(1984)Deluxe').title).toBe('Album Deluxe')
    expect(readNamedTitle('Album (1984 Tour)').title).toBe('Album (1984 Tour)')
    expect(readNamedTitle('Album (Part 1984)').title).toBe('Album (Part 1984)')
  })
})

describe('scan paths', () => {
  it('strips the storage root from paths inside it and leaves outside paths intact', () => {
    expect(pathBelow('Airtrove/Movies/Inception (2010).mkv', 'Airtrove')).toBe('Movies/Inception (2010).mkv')
    expect(pathBelow('/Airtrove/Severance.S01E01.mkv', '/Airtrove/')).toBe('Severance.S01E01.mkv')
    expect(pathBelow('Movies/Inception (2010).mkv', '')).toBe('Movies/Inception (2010).mkv')
    expect(pathBelow('Other/Inception (2010).mkv', 'Airtrove')).toBe('Other/Inception (2010).mkv')
    expect(pathBelow('Airtrove/Other/Inception (2010).mkv', 'Airtrove/Library')).toBe(
      'Airtrove/Other/Inception (2010).mkv',
    )
    expect(pathBelow('Airtrove', 'Airtrove')).toBe('Airtrove')
  })

  it('strips a leading video shelf folder only when nested below it', () => {
    expect(videoScanPath('Airtrove/Movies/Inception (2010)/Inception (2010).mkv', 'Airtrove')).toBe(
      'Inception (2010)/Inception (2010).mkv',
    )
    expect(videoScanPath('Airtrove/Inception (2010)/Inception (2010).mkv', 'Airtrove')).toBe(
      'Inception (2010)/Inception (2010).mkv',
    )
    expect(videoScanPath('Airtrove/Shows/Severance.S01E03.mkv', 'Airtrove')).toBe('Severance.S01E03.mkv')
    expect(videoScanPath('Airtrove/Series/Severance/Season 1/E03.mkv', 'Airtrove')).toBe('Severance/Season 1/E03.mkv')
    expect(videoScanPath('Airtrove/剧集/Severance.S01E01.mkv', 'Airtrove')).toBe('Severance.S01E01.mkv')
    expect(videoScanPath('Airtrove/Movies.mkv', 'Airtrove')).toBe('Movies.mkv')
    expect(videoScanPath('Airtrove/Movies', 'Airtrove')).toBe('Movies')
    expect(videoScanPath('Airtrove/Severance.S01E01.mkv', 'Airtrove')).toBe('Severance.S01E01.mkv')
    expect(foldersBelow('Airtrove/Music/Radiohead/OK Computer/01.flac', 'Airtrove')).toEqual([
      'Music',
      'Radiohead',
      'OK Computer',
    ])
  })
})

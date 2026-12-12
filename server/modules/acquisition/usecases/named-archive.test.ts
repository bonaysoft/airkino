import { NoArchivableFilesError } from '@server/kernel/errors'
import { audiobookGroupKey, parseAudioPath, readAlbumGuess, readBookGuess } from '@tftt/airfin-core'
import { describe, expect, it } from 'vitest'
import { type ArchiveSubject, planDownloadArchive } from './named-archive'

const dirs = { music: 'Library/Records', ebook: 'Library/Books', audiobook: 'Library/Spoken' }
const book = {
  kind: 'book',
  format: 'audiobook',
  author: 'Jane Austen',
  title: 'Pride and Prejudice',
  year: 1813,
  titles: ['Pride and Prejudice', '傲慢与偏见'],
  creators: ['Jane Austen', '简·奥斯汀'],
  releaseTitle: 'Jane Austen - Pride and Prejudice',
} satisfies ArchiveSubject
const track = { title: 'Airbag', discNumber: 1, trackNumber: 1, durationMs: null, recordingKey: null }
const album = {
  kind: 'album',
  title: 'OK Computer',
  artist: 'Radiohead',
  year: 1997,
  titles: ['OK Computer'],
  creators: ['Radiohead'],
  releaseTitle: 'Radiohead - OK Computer (1997) [FLAC 16bit-44.1kHz]',
  tracks: [track],
  recordingKey: null,
} satisfies ArchiveSubject

function paths(subject: ArchiveSubject, ...sources: string[]) {
  const files = sources.map((path, fileIdx) => ({ path, fileIdx, sizeBytes: 123 }))
  return planDownloadArchive(files, subject, dirs).map((file) => file.path)
}

describe('music and book archive paths', () => {
  it('round trips a track through both album and track parsers, keeping only a unique disc and title match', () => {
    const twoDiscs = { ...album, tracks: [track, { ...track, discNumber: 2 }] }
    const archived = paths(twoDiscs, '01 - Airbag.flac', 'Radiohead/OK Computer/CD2/01 - Radiohead - Airbag.FLAC')
    expect(archived).toEqual(['Library/Records/Radiohead/OK Computer (1997)/CD 2/01 - Airbag.flac'])
    expect(readAlbumGuess(archived[0]!, '', dirs)).toMatchObject({
      title: 'OK Computer',
      creator: 'Radiohead',
      year: 1997,
    })
    expect(parseAudioPath(archived[0]!)).toMatchObject({ title: 'Airbag', discNumber: 2, trackNumber: 1 })
    expect(paths(album, '01 - Airbag.flac')).toEqual(['Library/Records/Radiohead/OK Computer (1997)/01 - Airbag.flac'])
  })

  it('rejects unrelated music even if the requested album, artist or track number is present [spec: music/get/track-by-number-only]', () => {
    expect(
      paths(
        album,
        'Radiohead/OK Computer/01.flac',
        'Track 01.mp3',
        '01. Nine Inch Nails - Airbag.flac',
        '01 Airbag (Karaoke Version).mp3',
        '01 - Airbag (Live).flac',
        'Other Artist/OK Computer/01 Airbag.mp3',
        'Radiohead/OK Computer/01 Airbag.m4b',
        'Radiohead/OK Computer/CD 2/01 Airbag.flac',
        'Radiohead/OK Computer/01 Airbag.constructor',
      ),
    ).toEqual([])
    expect(
      paths(
        { ...album, releaseTitle: 'Radiohead - OK Computer (Karaoke Version)' },
        'Radiohead/OK Computer/01 Airbag.mp3',
      ),
    ).toEqual([])
    expect(paths({ ...album, releaseTitle: 'Unknown' }, '01 Airbag.mp3')).toEqual([])
    for (const version of ['Live', 'Remix', 'Acoustic']) {
      const releaseTitle = `Radiohead - OK Computer (${version}) [FLAC]`
      expect(paths({ ...album, releaseTitle }, 'Radiohead/OK Computer/01 Airbag.flac')).toEqual([])
    }
  })

  it('rejects two sources for one recording, chapter or book instead of inventing extra parts', () => {
    expect(paths(album, '01 Airbag.mp3', '01 - Airbag.flac')).toEqual([])
    expect(paths(book, 'Chapter 1.mp3', '01.mp3')).toEqual([])
    expect(paths(book, 'Pride and Prejudice.m4b', 'Chapter 1.mp3')).toEqual([])
    expect(
      paths({ ...book, format: 'ebook' }, 'Pride and Prejudice.epub', 'Pride and Prejudice by Jane Austen.EPUB'),
    ).toEqual([])
  })

  it('preserves a separate file for each ebook format of the same work', () => {
    const formats = paths(
      { ...book, format: 'ebook' },
      'Pride and Prejudice.epub',
      'Pride and Prejudice.pdf',
      'Pride and Prejudice.mobi',
    )
    expect(formats).toEqual(
      ['epub', 'mobi', 'pdf'].map((ext) => `Library/Books/Jane Austen/Pride and Prejudice - Jane Austen (1813).${ext}`),
    )
  })

  it('rejects incomplete or contradictory chapter sequences before placing any part', () => {
    expect(paths(book, 'Disc 01 of 13.mp3')).toEqual([])
    expect(paths(book, '01.mp3', '03.mp3')).toEqual([])
    expect(paths(book, 'Disc 01 of 2.mp3', 'Disc 02 of 3.mp3')).toEqual([])
    expect(paths(book, 'Chapter 01 of 03.mp3', 'Chapter 2.mp3')).toEqual([])
    expect(paths(book, '02 - Chapter 2 of 2 - Emma.mp3', 'Chapter 1.mp3')).toEqual([])
    expect(paths(book, 'Chapter 1 of 1.mp3', 'Jane Austen/Pride and Prejudice/Disc 2 of 3: Emma.mp3')).toEqual([])
    expect(paths(book, 'Chapter 02.mp3')).toEqual([])
  })

  it('keeps complete chapter sets independent of totals declared for other books', () => {
    const group = 'Library/Spoken/Jane Austen/Pride and Prejudice (1813)'
    expect(
      paths(
        book,
        'Jane Austen/Emma/Chapter 02 of 13 - The Test.mp3',
        'Austen, Jane -- Emma -- Disc 03 of 13.mp3',
        '简·奥斯汀/傲慢与偏见/第１章.mp3',
        'Chapter 02 of 02.mp3',
      ),
    ).toEqual([`${group}/Chapter 01.mp3`, `${group}/Chapter 02.mp3`])
  })

  it('keeps slashes in titles and credits within a single path segment', () => {
    const acdc = {
      ...album,
      artist: 'AC/DC',
      creators: ['AC/DC'],
      title: 'A/B',
      titles: ['A/B'],
      tracks: [{ ...track, title: 'C/D' }],
    }
    expect(paths(acdc, 'AC_DC/A_B/01 C_D.flac')).toEqual(['Library/Records/AC DC/A B (1997)/01 - C D.flac'])
    const slash = { ...book, title: 'A/B', titles: ['A/B'], author: 'C/D', creators: ['C/D'], format: 'ebook' as const }
    expect(paths(slash, 'C_D/A_B.epub')).toEqual(['Library/Books/C D/A B - C D (1813).epub'])
  })

  it('reads back an attributed ebook and a standalone audiobook without a chapter group', () => {
    const ebook = paths({ ...book, format: 'ebook' }, '简·奥斯汀/傲慢與偏見.epub')
    const audio = paths(book, 'Jane Austen/Pride and Prejudice.m4b', 'Jane Austen/Emma.m4b')
    expect(ebook).toEqual(['Library/Books/Jane Austen/Pride and Prejudice - Jane Austen (1813).epub'])
    expect(audio).toEqual(['Library/Spoken/Jane Austen/Pride and Prejudice (1813).m4b'])
    for (const path of [...audio, ...ebook]) {
      expect(readBookGuess(path, '', dirs)).toMatchObject({ title: book.title, creator: book.author, year: book.year })
      expect(audiobookGroupKey(path, '', dirs)).toBeNull()
    }
  })

  it('requires work evidence for each chapter and reads it back from the one work folder [spec: books/file-names-the-book]', () => {
    const collection = { ...book, releaseTitle: 'Jane Austen Collection' }
    const archived = paths(
      collection,
      '01.mp3',
      'Jane Austen/Emma/Chapter 03.mp3',
      'Austen, Jane -- Emma -- Disc 01 of 13.mp3',
      'Austen, Jane -- Pride and Prejudice -- Disc 01 of 2.mp3',
      'Jane Austen/Pride and Prejudice/02 - Chapter 2.mp3',
      'Jane Austen/Pride and Prejudice/03 - Chapter 4.mp3',
      'Jane Austen/Pride and Prejudice/Chapter 04 - Emma.mp3',
    )
    const group = 'Library/Spoken/Jane Austen/Pride and Prejudice (1813)'
    expect(archived).toEqual([`${group}/Chapter 01.mp3`, `${group}/Chapter 02.mp3`])
    for (const path of archived) {
      expect(audiobookGroupKey(path, '', dirs)).toBe(group)
      expect(readBookGuess(path, '', dirs)).toMatchObject({ title: book.title, creator: book.author, year: book.year })
    }
    expect(paths(book, 'Chapter 1.mp3')).toEqual([`${group}/Chapter 01.mp3`])
  })

  it('keeps a numeric book title intact and rejects any path core would reinterpret', () => {
    const numeric = {
      ...book,
      title: '1984',
      titles: ['1984'],
      author: 'George Orwell',
      creators: ['George Orwell'],
      year: null,
    }
    expect(paths(numeric, 'George Orwell/1984.m4b')).toEqual(['Library/Spoken/George Orwell/1984.m4b'])
    expect(() => paths({ ...book, title: 'Chapter 5', titles: ['Chapter 5'] }, 'Jane Austen/Chapter 5.m4b')).toThrow(
      NoArchivableFilesError,
    )
  })
})

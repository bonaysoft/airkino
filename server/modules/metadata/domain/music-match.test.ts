import { describe, expect, it } from 'vitest'
import { matchRecording, matchSourceSong, type RecordingCandidate, type SongToMatch } from './music-match'

function song(overrides: Partial<SongToMatch> = {}): SongToMatch {
  return { title: '晴天', artists: ['周杰伦'], durationMs: 269_000, albumTitle: '叶惠美', ...overrides }
}

function release(
  releaseGroupMbid: string,
  title: string,
  overrides: Partial<RecordingCandidate['releases'][number]> = {},
): RecordingCandidate['releases'][number] {
  return {
    releaseGroupMbid,
    title,
    primaryType: 'Album',
    secondaryTypes: [],
    status: 'Official',
    date: '2003-07-31',
    ...overrides,
  }
}

function candidate(overrides: Partial<RecordingCandidate> = {}): RecordingCandidate {
  return {
    mbid: 'rec-studio',
    title: '晴天',
    disambiguation: null,
    artists: ['周杰倫', '周杰伦'],
    lengthMs: 269_500,
    releases: [release('rg-yehuimei', '叶惠美')],
    ...overrides,
  }
}

describe('matchRecording [spec: music/playlists/songs-matched]', () => {
  it('matches a song by title, artist and length, filed under the album the connector names', () => {
    expect(
      matchRecording(song(), [
        candidate({
          releases: [release('rg-earlier', 'Earlier Album', { date: '2001-01-01' }), release('rg-yehuimei', '叶惠美')],
        }),
      ]),
    ).toEqual({ recordingMbid: 'rec-studio', releaseGroupMbid: 'rg-yehuimei' })
  })

  it('ignores case, width and punctuation in names', () => {
    expect(
      matchRecording(song({ title: 'Paranoid Android', artists: ['RADIOHEAD'], albumTitle: null }), [
        candidate({ title: 'Paranoid  Android!', artists: ['Radiohead'], releases: [release('rg-ok', 'OK Computer')] }),
      ]),
    ).toEqual({ recordingMbid: 'rec-studio', releaseGroupMbid: 'rg-ok' })
  })

  it('refuses a different title, an artist not in common, or a length more than five seconds off', () => {
    expect(matchRecording(song(), [candidate({ title: '雨天' })])).toBeNull()
    expect(matchRecording(song(), [candidate({ artists: ['林俊杰'] })])).toBeNull()
    expect(matchRecording(song(), [candidate({ lengthMs: 280_000 })])).toBeNull()
    expect(matchRecording(song(), [candidate({ releases: [] })])).toBeNull()
  })

  it('accepts a length either side does not know', () => {
    expect(matchRecording(song({ durationMs: null }), [candidate({ lengthMs: 400_000 })])).not.toBeNull()
    expect(matchRecording(song(), [candidate({ lengthMs: null })])).not.toBeNull()
  })

  it('ties a live, instrumental or remixed version only to the same kind of version', () => {
    const live = candidate({
      mbid: 'rec-live',
      title: '晴天',
      disambiguation: 'live, 2004-10-02',
      releases: [release('rg-live', '无与伦比演唱会')],
    })
    expect(matchRecording(song(), [live, candidate()])?.recordingMbid).toBe('rec-studio')
    expect(matchRecording(song({ title: '晴天 (Live)', albumTitle: null }), [candidate(), live])?.recordingMbid).toBe(
      'rec-live',
    )
    expect(matchRecording(song({ title: '晴天 (伴奏)' }), [candidate()])).toBeNull()
    expect(matchRecording(song({ title: '晴天 (Remix)' }), [candidate()])).toBeNull()
  })

  it('prefers the candidate on the connector album, and otherwise the earliest studio album', () => {
    const single = candidate({
      mbid: 'rec-single',
      releases: [release('rg-single', '晴天', { primaryType: 'Single', date: '2003-01-01' })],
    })
    expect(matchRecording(song(), [single, candidate()])?.recordingMbid).toBe('rec-studio')
    expect(
      matchRecording(song({ albumTitle: 'Unknown' }), [
        candidate({
          releases: [
            release('rg-later', 'Later Album', { date: '2010-01-01' }),
            release('rg-comp', 'Hits', { date: '2001-01-01', secondaryTypes: ['Compilation'] }),
            release('rg-single', '晴天', { primaryType: 'Single', date: '2002-01-01' }),
            release('rg-first', 'First Album', { date: '2003-07-31' }),
            release('rg-bootleg', 'Bootleg', { status: 'Bootleg', date: '1999-01-01' }),
          ],
        }),
      ]),
    ).toEqual({ recordingMbid: 'rec-studio', releaseGroupMbid: 'rg-first' })
  })
})

describe('matchSourceSong [spec: music/get/song-from-source]', () => {
  const recording = { title: '晴天', artists: ['周杰伦'], lengthMs: 269_000 }
  const offered = (title: string, overrides: Partial<{ artists: string[]; durationMs: number | null }> = {}) => ({
    id: title,
    title,
    artists: ['周杰伦'],
    durationMs: 269_400,
    ...overrides,
  })

  it('takes the first connector song with the same title, artist, length and version', () => {
    expect(
      matchSourceSong(recording, [
        offered('晴天 (Live)'),
        offered('晴天', { artists: ['翻唱歌手'] }),
        offered('晴天', { durationMs: 300_000 }),
        offered('晴天'),
      ])?.id,
    ).toBe('晴天')
  })

  it('takes a live recording only from a live song, and finds nothing when none fits', () => {
    expect(
      matchSourceSong({ ...recording, disambiguation: 'live' }, [offered('晴天'), offered('晴天 (Live)')])?.id,
    ).toBe('晴天 (Live)')
    expect(matchSourceSong(recording, [offered('雨天')])).toBeNull()
  })
})

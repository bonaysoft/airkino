// Members' songs, lists, marks and synced playlists, kept in memory for use-case tests. The real
// repositories are proved against D1 by the API tests; these keep their rules.
import { type CatalogKey, type FilePlacement, type LibraryCatalog, likedSongsListId } from '@server/modules/library'
import type {
  BookPlace,
  ConnectorPlaylistRecord,
  ConnectorPlaylistsRepo,
  ItemMark,
  MarkedWork,
  MemberStateRepo,
  PlayStateRepo,
  SongAvailability,
  SongAvailabilityRepo,
  SongInput,
  SongList,
  SongListsRepo,
  SongRecord,
  SongsRepo,
} from '@server/usecases/ports'
import { parseMediaKey } from '@shared/media-key'

type StoredSong = Omit<SongRecord, 'held' | 'musicbrainz'> & {
  held: boolean
  match: { recordingKey: string | null; albumKey: string | null; checkedAt: number } | null
}

/** Songs of music services and MusicBrainz, by item id. */
export function memorySongs(seed: Array<Partial<SongRecord> & Pick<SongRecord, 'provider' | 'externalId'>> = []) {
  const songs = new Map<string, StoredSong>()
  let next = 1
  const add = (input: Partial<SongRecord> & Pick<SongRecord, 'provider' | 'externalId'>) => {
    const id = input.id ?? `song-${next++}`
    const mediaKey =
      input.mediaKey ??
      (input.provider === 'musicbrainz'
        ? `musicbrainz:recording:${input.externalId}`
        : `${input.provider}:track:${input.externalId}`)
    const stored: StoredSong = {
      id,
      provider: input.provider,
      externalId: input.externalId,
      mediaKey,
      title: input.title ?? input.externalId,
      artists: input.artists ?? [],
      album: input.album ?? null,
      coverUrl: input.coverUrl ?? null,
      durationMs: input.durationMs ?? null,
      held: input.held ?? false,
      match:
        input.musicbrainz && input.musicbrainz.status !== 'pending'
          ? { recordingKey: input.musicbrainz.recordingKey, albumKey: input.musicbrainz.albumKey, checkedAt: 0 }
          : null,
    }
    songs.set(id, stored)
    return stored
  }
  for (const song of seed) add(song)
  const toRecord = (song: StoredSong): SongRecord => {
    const { match, ...rest } = song
    return {
      ...rest,
      musicbrainz: match
        ? {
            status: match.recordingKey ? 'matched' : 'not_found',
            recordingKey: match.recordingKey,
            albumKey: match.albumKey,
          }
        : {
            status: song.provider === 'musicbrainz' ? 'matched' : 'pending',
            recordingKey: song.provider === 'musicbrainz' ? song.mediaKey : null,
            albumKey: null,
          },
    }
  }
  const byKey = (mediaKey: string) => [...songs.values()].find((song) => song.mediaKey === mediaKey)
  const listedIds = new Set<string>()
  const repo: SongsRepo = {
    async record(inputs: readonly SongInput[]) {
      return inputs.map((input) => {
        const mediaKey = `${input.provider}:track:${input.externalId}`
        const found = byKey(mediaKey)
        const album = input.album
          ? {
              id: `album:${input.provider}:${input.album.externalId}`,
              provider: input.provider,
              externalId: input.album.externalId,
              title: input.album.title,
              artists: input.album.artists,
              releaseDate: input.album.releaseDate,
              coverUrl: input.album.coverUrl,
              discNumber: input.album.discNumber,
              trackNumber: input.album.trackNumber,
              refreshedAt: input.album.refreshed ? Date.now() : null,
            }
          : null
        if (found) {
          Object.assign(found, { title: input.title, artists: input.artists, album: album ?? found.album })
          return found.id
        }
        return add({ ...input, mediaKey, album }).id
      })
    },
    async list(itemIds) {
      return itemIds.flatMap((id) => {
        const song = songs.get(id)
        return song ? [toRecord(song)] : []
      })
    },
    async get(itemId) {
      const song = songs.get(itemId)
      return song ? toRecord(song) : null
    },
    async findByMediaKey(mediaKey) {
      if (!parseMediaKey(mediaKey)) return null
      const song = byKey(mediaKey)
      return song ? toRecord(song) : null
    },
    async listFreshAlbums(provider, externalIds, since) {
      const albums = new Map<string, NonNullable<SongRecord['album']>>()
      for (const song of songs.values()) {
        const album = song.album
        if (album?.provider === provider && externalIds.includes(album.externalId) && (album.refreshedAt ?? 0) > since)
          albums.set(album.externalId, album)
      }
      return [...albums.values()]
    },
    async listToMatch(staleBefore, limit) {
      return [...songs.values()]
        .filter((song) => listedIds.has(song.id) && song.provider !== 'musicbrainz')
        .filter((song) => !song.match || (song.match.recordingKey === null && song.match.checkedAt <= staleBefore))
        .slice(0, limit)
        .map(toRecord)
    },
    async setMatch(itemId, match) {
      const song = songs.get(itemId)
      if (song) song.match = { ...match }
    },
    async listListed(provider, after, limit) {
      return [...songs.values()]
        .filter((song) => listedIds.has(song.id) && song.provider === provider && (after === null || song.id > after))
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit)
        .map(toRecord)
    },
  }
  return {
    repo,
    add: (input: Partial<SongRecord> & Pick<SongRecord, 'provider' | 'externalId'>) => toRecord(add(input)),
    song: (id: string) => songs.get(id),
    /** Marks songs as in some member's list, as the list repo does. */
    listed: listedIds,
  }
}

/** Members' lists of songs over memory songs. */
export function memorySongLists(songs: ReturnType<typeof memorySongs>) {
  const lists = new Map<string, SongList & { ownerUserId: string; deleted: boolean }>()
  const entries = new Map<string, Array<{ entryId: string; itemId: string; addedAt: number }>>()
  let next = 1
  const live = (id: string) => {
    const list = lists.get(id)
    return list && !list.deleted ? list : null
  }
  const touch = (listId: string) => {
    for (const entry of entries.get(listId) ?? []) songs.listed.add(entry.itemId)
  }
  const make = (id: string, userId: string, name: string) => {
    const now = Date.now()
    const list = { id, name, ownerUserId: userId, createdAt: now, updatedAt: now, deleted: false }
    lists.set(id, list)
    entries.set(id, [])
    return list
  }
  const view = ({ id, name, createdAt, updatedAt }: SongList) => ({ id, name, createdAt, updatedAt })
  const repo: SongListsRepo = {
    async likedSongs(userId) {
      const id = await likedSongsListId(userId)
      const found = live(id)
      if (found) return view(found)
      return view(make(id, userId, 'Liked songs'))
    },
    async get(userId, id) {
      const list = live(id)
      return list && list.ownerUserId === userId ? view(list) : null
    },
    async list(userId) {
      return [...lists.values()]
        .filter((list) => !list.deleted && list.ownerUserId === userId)
        .map((list) => ({ ...view(list), songCount: entries.get(list.id)?.length ?? 0 }))
    },
    async create(userId, name) {
      return { id: make(`list-${next++}`, userId, name).id }
    },
    async rename(id, name) {
      const list = live(id)
      if (list) list.name = name
    },
    async delete(id) {
      const list = live(id)
      if (list) list.deleted = true
      entries.set(id, [])
    },
    async entries(listId) {
      if (!live(listId)) return []
      const loaded = await songs.repo.list((entries.get(listId) ?? []).map((entry) => entry.itemId))
      const byId = new Map(loaded.map((song) => [song.id, song]))
      return (entries.get(listId) ?? []).flatMap((entry) => {
        const song = byId.get(entry.itemId)
        return song ? [{ entryId: entry.entryId, song, addedAt: entry.addedAt }] : []
      })
    },
    async add(listId, itemId) {
      const list = entries.get(listId) ?? []
      if (!list.some((entry) => entry.itemId === itemId))
        list.push({ entryId: `entry-${next++}`, itemId, addedAt: Date.now() })
      entries.set(listId, list)
      touch(listId)
    },
    async remove(listId, itemId) {
      const list = entries.get(listId) ?? []
      const kept = list.filter((entry) => entry.itemId !== itemId)
      entries.set(listId, kept)
      return kept.length !== list.length
    },
    async replace(listId, itemIds) {
      entries.set(
        listId,
        itemIds.map((itemId) => ({ entryId: `entry-${next++}`, itemId, addedAt: Date.now() })),
      )
      touch(listId)
    },
    async has(listId, itemIds) {
      const present = new Set((entries.get(listId) ?? []).map((entry) => entry.itemId))
      return new Set(itemIds.filter((id) => present.has(id)))
    },
  }
  return { repo, lists, entries }
}

/** The playlists of members' music connectors. */
export function memoryConnectorPlaylists(connectors: Record<string, { userId: string; kind: string }> = {}) {
  const playlists: ConnectorPlaylistRecord[] = []
  let next = 1
  const repo: ConnectorPlaylistsRepo = {
    async listForConnector(connectorId) {
      return playlists.filter((item) => item.connectorId === connectorId).map((item) => ({ ...item }))
    },
    async get(id) {
      const found = playlists.find((item) => item.id === id)
      return found ? { ...found } : null
    },
    async listChosen(userId) {
      return playlists.filter((item) => item.userId === userId && item.listId).map((item) => ({ ...item }))
    },
    async findByList(listId) {
      const found = playlists.find((item) => item.listId === listId)
      return found ? { ...found } : null
    },
    async upsert(connectorId, input, now) {
      const found = playlists.find((item) => item.connectorId === connectorId && item.externalId === input.externalId)
      if (found) {
        Object.assign(found, input, { updatedAt: now })
        return { ...found }
      }
      const connector = connectors[connectorId] ?? { userId: 'user-1', kind: 'netease' }
      const record: ConnectorPlaylistRecord = {
        id: `playlist-${next++}`,
        connectorId,
        userId: connector.userId,
        provider: connector.kind,
        ...input,
        listId: null,
        isRequestingSongs: false,
        requestsCheckedAt: null,
        syncedAt: null,
        createdAt: now,
        updatedAt: now,
      }
      playlists.push(record)
      return { ...record }
    },
    async setList(id, listId, now) {
      const found = playlists.find((item) => item.id === id)
      if (found) Object.assign(found, { listId, updatedAt: now })
    },
    async markSynced(id, now) {
      const found = playlists.find((item) => item.id === id)
      if (found) found.syncedAt = now
    },
    async setRequestingSongs(id, enabled, now) {
      const found = playlists.find((item) => item.id === id)
      if (!found) return null
      Object.assign(found, { isRequestingSongs: enabled, updatedAt: now })
      return { ...found }
    },
    async markRequestsChecked(id, now) {
      const found = playlists.find((item) => item.id === id)
      if (found) found.requestsCheckedAt = now
    },
    async listRequestingSongs() {
      return playlists.filter((item) => item.isRequestingSongs && item.listId).map((item) => ({ ...item }))
    },
    async removeMissing(connectorId, externalIds) {
      const removed = playlists.filter(
        (item) => item.connectorId === connectorId && !externalIds.includes(item.externalId),
      )
      for (const item of removed) playlists.splice(playlists.indexOf(item), 1)
      return removed
    },
  }
  return { repo, playlists }
}

/** Music sources' answers on whether a song can be fetched. */
export function memorySongAvailability() {
  const answers = new Map<string, Map<string, SongAvailability>>()
  const repo: SongAvailabilityRepo = {
    async forItems(musicSourceId, itemIds) {
      const source = answers.get(musicSourceId) ?? new Map()
      return new Map(itemIds.flatMap((id) => (source.has(id) ? [[id, source.get(id) as SongAvailability]] : [])))
    },
    async save(musicSourceId, saved) {
      const source = answers.get(musicSourceId) ?? new Map()
      for (const answer of saved) source.set(answer.itemId, { ...answer })
      answers.set(musicSourceId, source)
    },
    async clear(musicSourceId) {
      answers.delete(musicSourceId)
    },
  }
  return { repo, answers }
}

/**
 * A member's marks and book places, by item; works are the cards a test gives, or `workOf` names
 * the work a marked item is.
 */
export function memoryMemberState(works: MarkedWork[] = [], workOf?: (itemId: string) => MarkedWork | null) {
  const marks = new Map<string, Map<string, ItemMark>>()
  const places = new Map<string, Map<string, BookPlace & { updatedAt: number }>>()
  const of = (userId: string) => {
    const found = marks.get(userId) ?? new Map<string, ItemMark>()
    marks.set(userId, found)
    return found
  }
  const repo: MemberStateRepo = {
    async listMarked(userId, filter, page) {
      const own = of(userId)
      const named = new Set(works.map((work) => work.itemId))
      const others = workOf ? [...own.keys()].filter((id) => !named.has(id)).flatMap((id) => workOf(id) ?? []) : []
      const rows = [...works, ...others]
        .filter((work) => filter.types.includes(work.type))
        .flatMap((work) => {
          const mark = own.get(work.itemId)
          return mark ? [{ ...work, ...mark }] : []
        })
        .filter((row) =>
          filter.status === 'watched'
            ? row.playedAt !== null
            : filter.status === 'all'
              ? true
              : row.favoritedAt !== null && row.playedAt === null,
        )
        .filter((row) => !filter.onlyHeld || row.held)
      const sliced = page ? rows.slice(page.offset, page.offset + page.limit) : rows
      return { rows: sliced, total: rows.length }
    },
    async marksOf(userId, itemIds) {
      const own = of(userId)
      return new Map(itemIds.flatMap((id) => (own.has(id) ? [[id, { ...(own.get(id) as ItemMark) }]] : [])))
    },
    async setFavorite(userId, itemId, favoritedAt, now) {
      const own = of(userId)
      const mark = own.get(itemId) ?? { favoritedAt: null, playedAt: null, updatedAt: now }
      own.set(itemId, { ...mark, favoritedAt, updatedAt: now })
    },
    async listMarkedTitles() {
      const titles = new Map<string, { kind: 'movie' | 'tv'; tmdbId: number }>()
      for (const own of marks.values()) {
        for (const work of works) {
          if (!own.has(work.itemId) || work.tmdbId === null) continue
          if (work.type === 'Movie') titles.set(`movie:${work.tmdbId}`, { kind: 'movie', tmdbId: work.tmdbId })
          if (work.type === 'Series') titles.set(`tv:${work.tmdbId}`, { kind: 'tv', tmdbId: work.tmdbId })
        }
      }
      return [...titles.values()]
    },
    async placesOf(userId, itemIds) {
      const own = places.get(userId) ?? new Map()
      return new Map(itemIds.flatMap((id) => (own.has(id) ? [[id, own.get(id)]] : [])))
    },
    async savePlace(userId, itemId, place, finished, now) {
      const own = places.get(userId) ?? new Map()
      own.set(itemId, { ...place, updatedAt: now })
      places.set(userId, own)
      const mark = of(userId).get(itemId) ?? { favoritedAt: null, playedAt: null, updatedAt: now }
      of(userId).set(itemId, { ...mark, playedAt: finished ? now : null, updatedAt: now })
    },
  }
  /**
   * The play state Played writes through (the web's watched marks), kept as these marks' playedAt,
   * as jf_user_playback keeps both in one row.
   */
  const playStates: Pick<PlayStateRepo, 'listStates' | 'saveStates' | 'listTitleItemIds'> = {
    async listStates(userId, itemIds) {
      const own = of(userId)
      return itemIds.flatMap((itemId) => {
        const mark = own.get(itemId)
        if (!mark) return []
        const at = new Date(mark.playedAt ?? mark.updatedAt).toISOString()
        return [
          {
            itemId,
            positionTicks: 0,
            isPlayed: mark.playedAt !== null,
            playCount: mark.playedAt !== null ? 1 : 0,
            lastPlayedAt: mark.playedAt === null ? null : at,
            updatedAt: at,
          },
        ]
      })
    },
    async saveStates(userId, states) {
      const own = of(userId)
      for (const state of states) {
        const updatedAt = Date.parse(state.updatedAt)
        const mark = own.get(state.itemId) ?? { favoritedAt: null, playedAt: null, updatedAt }
        own.set(state.itemId, {
          ...mark,
          playedAt: state.isPlayed ? Date.parse(state.lastPlayedAt ?? state.updatedAt) : null,
          updatedAt,
        })
      }
    },
    async listTitleItemIds() {
      return []
    },
  }
  /** Marks a work as a member, as a test's setup does. */
  const mark = (userId: string, itemId: string, value: Partial<ItemMark>) => {
    const own = of(userId)
    own.set(itemId, { favoritedAt: null, playedAt: null, updatedAt: 0, ...own.get(itemId), ...value })
  }
  return { repo, marks, places, mark, playStates }
}

/**
 * The catalog's items a member marks, known by key: `describe` makes them, `knows` and `find`
 * read them. An item's id is its key, so a test names the item a mark is on by its key.
 */
export function memoryCatalog(known: readonly CatalogKey[] = []) {
  const items = new Set(known.map(catalogItemId))
  const described: Array<Omit<FilePlacement, 'mediaInfo'>> = []
  const catalog: Pick<LibraryCatalog, 'describe' | 'knows' | 'find'> = {
    async describe(placement) {
      described.push(placement)
      const ids = placement.items.map((node) => catalogItemId(node.key))
      for (const id of ids) items.add(id)
      return ids
    },
    async knows(key) {
      return items.has(catalogItemId(key))
    },
    async find(key) {
      const id = catalogItemId(key)
      return items.has(id) ? id : null
    },
  }
  return { catalog, items, described }
}

/** The id a memory catalog gives the item a key names. */
export function catalogItemId(key: CatalogKey): string {
  return JSON.stringify(key)
}

/**
 * A member's marks on films and series by media key (`tmdb:movie:1`), read from a memory member
 * state over a memory catalog, as the library's state was once kept.
 */
export function markedTitles(memberState: ReturnType<typeof memoryMemberState>, userId: string) {
  const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString())
  const marks = () => memberState.marks.get(userId) ?? new Map<string, ItemMark>()
  const mediaKeyOf = (itemId: string) => {
    const key = JSON.parse(itemId) as { type: string; externalId: string }
    return `tmdb:${key.type === 'Movie' ? 'movie' : 'tv'}:${key.externalId}`
  }
  return {
    get(mediaKey: string) {
      const itemId = [...marks().keys()].find((id) => mediaKeyOf(id) === mediaKey)
      const mark = itemId ? marks().get(itemId) : undefined
      return mark ? { savedAt: iso(mark.favoritedAt), watchedAt: iso(mark.playedAt) } : undefined
    },
    keys() {
      return [...marks().keys()].map(mediaKeyOf)
    },
  }
}

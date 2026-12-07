Feature: Admin connectors
  Administrators manage external connectors (media sources, indexers, downloaders).
  Connector config is stored; credentials never appear in list/summary responses.

  @admin/media-source-crud @api
  Scenario: An administrator manages a media source without leaking credentials
    Given an authenticated administrator
    When they create, fetch, update, and delete a media source
    Then each step succeeds and summary responses omit credentials

  @admin/shared-storages @api
  Scenario: Storages and downloaders configured by an administrator serve every user
    Given an authenticated administrator who creates a storage and a downloader
    When a regular user submits a download
    Then the regular user can choose that downloader and the download goes to the default storage

  @admin/storage-write-requires-admin @api
  Scenario: Only administrators manage storages and downloaders
    Given an authenticated regular user
    When they try to create, change, delete or probe a storage or a downloader
    Then each request is refused as forbidden

  @admin/system-group-admin-only @web
  Scenario: Regular users do not see the System group
    Given an authenticated regular user
    When they open the app
    Then the System group with Downloaders and Storages is not shown to them

  @admin/knaben-opt-in @api
  Scenario: Knaben is available after an administrator adds it
    Given a freshly installed instance
    When an administrator searches for releases
    Then the indexer list is empty and they are pointed to Admin > Indexing to add one
    And after they add Knaben, searches use its configured address and degrade gracefully when the upstream fails or rate-limits

  @admin/tmdb-connections @api
  Scenario: TMDB media source reports proxy and direct connections in runtime configuration
    Given an authenticated administrator
    When they read runtime configuration and switch TMDB between proxy and direct connections
    Then runtime configuration reports the active connection and readiness, and direct requests go to TMDB

  @admin/metadata-source-connections @api
  Scenario: Each metadata provider reads AirMeta in the proxy connection and the provider itself in the direct connection
    Given an authenticated administrator and AirMeta, which lists the providers it mirrors
    When they choose the proxy connection for TMDB or MusicBrainz
    Then searches and details for that provider, and album covers for MusicBrainz, are read from AirMeta without credentials
    And when they choose the direct connection, TMDB is read directly with their own key and raw MusicBrainz requests go directly without a key
    And composed music search, album details, and artist pages come from AirMeta on both connections
    And Open Library, while they have not chosen a mode for it, is read from AirMeta whenever AirMeta lists it

  @admin/metadata-source-proxy-only-listed @web
  Scenario: The proxy connection is offered only for providers AirMeta lists
    Given an authenticated administrator on the media sources page
    When AirMeta does not list a provider
    Then that provider offers only the direct connection

  @admin/metadata-source-sample @web
  Scenario: Each metadata source shows a sample read through its current settings
    Given an authenticated administrator on Admin › Metadata › Sources
    When they switch a source between proxy and direct
    Then its card reads a sample item again through the new settings
    And when the read fails, the card says why

  @admin/metadata-sources-one-list @web
  Scenario: Admin › Metadata › Sources lists every metadata and subtitle source alike
    Given an authenticated administrator on Admin › Metadata › Sources
    When the page loads
    Then every metadata source and every subtitle source is listed together, the required sources first
    And each says how it is read (through AirMeta, with the administrator's own key, or directly), what it last found, and whether it works

  @admin/metadata-source-before-use @usecase
  Scenario: Airkino reads no outside source that is not listed on Admin › Metadata › Sources
    Given an outside service Airkino reads metadata, artwork, charts or schedules from
    Then it has its own row on Admin › Metadata › Sources
    And one that requires an instance key has a switch and its key, and is read only while it is on
    And TMDB and fanart.tv stay on while AirMeta serves them or an instance key is saved
    And one that needs no credentials is on and cannot be turned off, and is not read while AirMeta does not serve one AirMeta alone serves
    And one that needs no credentials but changes what titles show (Bangumi, Douban Book) has a switch, and is not read while it is off
    And AirMeta has one row for composed data, with its upstreams listed and no switch

  @admin/metadata-source-key-on-enable @web
  Scenario: Turning on a source that needs a key asks for the key first
    Given an authenticated administrator on Admin › Metadata › Sources
    When they turn on a metadata or subtitle source that needs a key or an account and has none
    Then they are asked for it, nothing is saved until they give it, and the source is turned on with it

  @admin/metadata-addons @api
  Scenario: Optional metadata providers add scores and logos to a title
    Given OMDb and MDBList are turned on and fanart.tv is available
    When anyone opens a title that has an IMDb id and no TMDB logo
    Then the title shows its IMDb, Rotten Tomatoes, Metacritic, Letterboxd and Trakt scores, each once, and the fanart.tv logo

  @admin/metadata-addons-through-airmeta @usecase
  Scenario: An add-on without the administrator's key reads AirMeta
    Given AirMeta lists OMDb, fanart.tv and MDBList
    When Airkino reads an enabled add-on without an instance key
    Then its reads go to AirMeta and carry no key
    And once the administrator saves their own key, its reads go to the provider itself with that key

  @admin/fanart-source @usecase
  Scenario: fanart.tv uses AirMeta by default and accepts an instance key
    Given AirMeta lists fanart.tv and no instance key is saved
    Then the fanart.tv row shows AirMeta and has no on/off switch
    And title and artist artwork is read through AirMeta
    When the administrator saves an instance key
    Then artwork is read directly from fanart.tv with that key

  @admin/metadata-public-addons-through-airmeta @usecase
  Scenario: A turned-on Bangumi reads AirMeta when AirMeta serves it
    Given the administrator has turned Bangumi on
    When AirMeta lists Bangumi
    Then Bangumi's searches and subjects are read from AirMeta, and its row says it is read through AirMeta
    And when AirMeta does not list it, Bangumi's own public API is read instead
    And Bangumi stays off until the administrator turns it on, whether or not AirMeta lists it

  @admin/metadata-addons-default-on @usecase
  Scenario: The add-ons AirMeta serves are on until the administrator turns them off
    Given an instance whose administrator never changed the add-ons
    When AirMeta lists OMDb, fanart.tv and MDBList
    Then those add-ons are on without an instance key
    And OMDb and MDBList stay off if the administrator turns them off
    And an add-on that needs a key and that AirMeta does not list stays off until it gets one

  @admin/metadata-display-language @api
  Scenario: The instance's display language is the default language of titles and overviews
    Given an administrator who sets the display language to English
    When a member who reads Airkino in Chinese and has no display language of their own opens a title
    Then its name and overview are in English

  @admin/metadata-member-language @usecase
  Scenario: A member's own display language comes before the instance's
    Given an instance whose display language is English
    When a member who chose their own display language opens a title
    Then its name and overview are in the member's language
    And a member with no choice of their own and no instance language sees their interface language

  @admin/metadata-refresh-airing @usecase
  Scenario: Airing series refresh daily, the rest at the chosen frequency
    Given an administrator who refreshes library metadata monthly
    When the scheduled refresh runs
    Then series TMDB lists as still airing are refreshed when their metadata is a day old
    And every other library item when its metadata is a month old
    And Admin › Metadata › Preferences shows the date of the last full refresh

  @admin/subtitles-auto-fetch @api
  Scenario: A newly indexed film gets a Simplified Chinese subtitle on its own, selectable in players
    Given an administrator who turned on a subtitle source
    When a film is indexed and the subtitle search runs
    Then the best Simplified Chinese subtitle is fetched and stored
    And Jellyfin clients and the web player list it as a subtitle to choose

  @admin/subtitles-sync @domain
  Scenario: A fetched subtitle's timings are fitted to the library's version
    Given automatic timing is on and a subtitle timed for another release of the film
    When the subtitle is fetched
    Then it is shifted and, for another frame rate, stretched to match a subtitle timed for the library's release
    And without such a subtitle only a frame-rate mismatch the film's runtime shows is corrected

  @admin/subtitles-retry @usecase
  Scenario: A film without a Chinese subtitle is looked for again at the chosen frequency
    Given subtitles are looked for daily for at most 30 days
    When no source has a Chinese subtitle for a film
    Then it is looked for again the next day, until 30 days after its first search
    And Admin › Metadata › Subtitles lists it among the films and episodes still missing one

  @admin/subtitles-machine-translation @usecase
  Scenario: Machine translation fills in until a human subtitle turns up
    Given an administrator who turned on machine translation with an OpenAI-compatible API
    When no source has a Chinese subtitle for a film, but there is an English one
    Then the English subtitle is translated into Chinese and labelled "机翻"
    And once a human Chinese subtitle is found it replaces the translation

  @admin/subtitles-settings @web
  Scenario: Admin › Metadata › Subtitles shows the coverage and the rules
    Given a library where some films have Chinese subtitles and some do not
    When an administrator opens Admin › Metadata › Subtitles
    Then it shows the share of films and episodes with Chinese subtitles and the ones still missing
    And the rule sentence, automatic timing and machine translation can be changed there

  @admin/site-origin @usecase
  Scenario: The site origin is the first signed-in administrator's until one changes it
    Given an instance without PUBLIC_APP_ORIGIN and no saved site origin
    When anonymous requests reach it, and then a signed-in administrator's request does
    Then each anonymous request uses its own origin without saving it, the administrator's origin is saved, and later requests on other hosts keep it

  @admin/site-origin-api @api
  Scenario: An administrator changes the site origin in Admin › Instance
    Given an instance whose site origin the first administrator's visit set
    When an administrator saves another HTTPS origin in Admin › Instance
    Then the instance uses it from the next request, and anything but an HTTPS origin is refused

  @admin/site-origin-from-environment @api
  Scenario: PUBLIC_APP_ORIGIN fixes the site origin
    Given an instance with PUBLIC_APP_ORIGIN set
    When an administrator opens Admin › Instance
    Then the origin is shown as set by the environment and cannot be changed there

  @admin/instance-settings @usecase
  Scenario: Admin › Instance keeps the instance-wide settings
    Given an administrator
    When they save the mail sender, the Trakt app, music tags and the Stremio stream limit
    Then each is kept, the Trakt client secret sealed, and an invalid value saves nothing

  @admin/instance-settings-api @api
  Scenario: Instance settings apply to the next request
    Given an administrator who saves the mail sender, the Trakt app, music tags and the Stremio stream limit
    When the next request comes in
    Then it uses them, and the Trakt client secret is never returned

  @admin/instance-settings-page @web
  Scenario: Admin › Site edits each site setting on its own
    Given an administrator on Admin › Site
    When they change the site address, the mail sender, the Trakt app, music tags or the Stremio stream limit
    Then that setting is saved, with a warning that passkeys are bound to the site's domain

  @admin/instance-secret @usecase
  Scenario: An instance runs without any secret configured
    Given an instance with no AIRKINO_SECRET
    When it first needs a secret
    Then it generates an instance secret once and derives an independent secret for each purpose from it

  @admin/instance-secret-stored @api
  Scenario: The generated instance secret is kept in D1
    Given an instance with no AIRKINO_SECRET
    When it serves requests
    Then the generated instance secret is stored in D1 and every request derives the same secrets from it

  @admin/overview-architecture @web
  Scenario: The overview shows how the instance fits together
    Given an instance with members, metadata sources, indexers, download nodes and storage
    When an administrator opens Admin › Overview
    Then the architecture shows them around Airkino with their known states and links to manage them
    And member activity shows when the member was last active

  @admin/overview-setup @web
  Scenario: The overview leads to setup for missing services
    Given an instance with no storage, download node, indexer or available metadata source
    When the administrator opens Admin › Overview
    Then each missing service is marked as needing setup and links to its settings

  @admin/overview-activity @web
  Scenario: The architecture highlights work as it happens
    Given recent service activity and a download reporting an upload to storage
    When the administrator watches the overview
    Then the latest activity is named and its connection briefly lights up
    And the upload connection shows activity while the task is transferring
    And quiet connections have no moving lights

  @admin/download-nodes @web
  Scenario: Admin › Downloads › Nodes shows what each node is doing
    Given the hosted download and two nodes of the instance's own, one online and downloading, one offline on an older version
    When an administrator opens Admin › Downloads
    Then the online node shows its speed, its running tasks, what it downloaded this week, and each film it is downloading with progress and time left
    And the offline node says which node new tasks go to while it is away, how many tasks wait for it, and that its version is old, with the command to update it

  @admin/download-node-join @web
  Scenario: An administrator adds a node without leaving the page
    Given an administrator on Admin › Downloads
    When they choose Add node
    Then the page opens, in place, a one-time join command for Docker, Docker Compose, Synology or running directly
    And it waits for the node, closes when the node joins, and removes the unused downloader when canceled

  @admin/download-tasks @api
  Scenario: Administrators list every user's downloads, with who asked for each
    Given downloads of several users on several nodes, one fulfilling another user's request
    When an administrator lists the tasks, by state, node or requester
    Then each task names its node, its requester and the request it fulfils, with how many tasks each state holds
    And regular users are refused, while an administrator may remove another user's finished download

  @admin/download-task-details @web
  Scenario: An administrator reads and acts on any download from the Tasks tab
    Given running and failed downloads
    When an administrator filters the Tasks tab by state, node and requester and opens a task
    Then it shows the release name, info hash, pieces, source, node, transfer speeds, where it is stored and its files
    And they can cancel a running or queued download, and retry a failed one or pick another release for its request
    And a running download of a film or episode they can stream offers to watch it while it downloads

  @admin/background-tasks @e2e
  Scenario: Administrators monitor and run a scheduled task
    Given an administrator and a regular member
    When the administrator opens Background tasks
    Then tasks are described by what they accomplish
    And automatic-only maintenance is visible and cannot be started by hand
    When the administrator runs a task
    Then its latest result shows a manual run without moving its schedule
    And a task already waiting or running cannot be started again
    And a regular member cannot read or start background tasks

  @admin/background-yields-when-busy @usecase
  Scenario: Background work pauses while the metadata service is busy
    Given the metadata service said it is busy for a minute
    When a scheduled job would read metadata within that minute
    Then it reads nothing from the metadata service
    And it resumes on its next run after the minute

  @platform/event-subscriber-retried @usecase
  Scenario: A subscriber that fails is retried without failing what published the event
    Given an event with two subscribers, the first of which fails
    When the event is published
    Then the publisher's result stands and the second subscriber runs
    And the failed subscriber is run again later until it succeeds

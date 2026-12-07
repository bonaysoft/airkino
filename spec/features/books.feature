Feature: Books
  Books has the same three tabs as Films & Series and Music: Library (the books the drive holds),
  Discover (Open Library's and Douban Book's lists) and Saved (the books the member saved). A book can be held
  as an ebook, an audiobook or both. An ebook is read in the browser by default and can also be
  downloaded as its file. An audiobook plays in the persistent mini player. A book is asked for
  whole: it is got in each format a release is found in, under the book rules of the fulfilment rules.

  @books/library @web
  Scenario: Books → Library lists the books the drive holds, by format
    Given ebooks and audiobooks in the library
    When a member opens Books
    Then the Library tab shows each book's cover, author, the formats held and how far the member is
    And it can be narrowed to ebooks or audiobooks, by reading state and by subject

  @books/two-formats @api
  Scenario: A book held in both formats keeps progress for each format
    Given a book whose ebook and audiobook are both filed in the library
    When a member opens the book page
    Then they can read the ebook and listen to the audiobook from it
    And the place reached in one format is kept apart from the place reached in the other

  @books/read-in-browser @web
  Scenario: An ebook is read in the browser and remembers where the member stopped
    Given an ebook in the library as an EPUB, MOBI, AZW3, FB2, CBZ or PDF
    When a member reads it from the book page
    Then it opens in the browser reader at the place they last reached
    And turning pages saves the new place
    And the file can be downloaded instead from the book page

  @books/reader-navigation @web
  Scenario: A reader finds their way around an EPUB
    Given an EPUB from the library
    When a member reads it in the browser
    Then they can open its contents and go to any chapter
    And they can search the whole book and go to any match
    And they can drag the progress bar to any point in the book
    And a footnote opens over the page without leaving it

  @books/reading-settings @web
  Scenario: A member reads with their own text size, spacing, typeface and layout
    Given a member reading an EPUB in the browser
    When they change the text size, line spacing, typeface or switch between pages and one long scroll
    Then the book is laid out that way at once
    And every book they open on that device reads the same way

  @books/highlights-and-notes @web
  Scenario: A reader highlights passages, writes notes on them and finds them again
    Given a member reading an EPUB, MOBI, AZW3 or FB2 in the browser
    When they select some text and pick a colour
    Then the passage stays highlighted in that colour, on this and every other device
    And they can write a note on a highlight, change its colour or remove it
    And the list of their highlights and notes takes them back to any of them

  @books/annotations-private @api
  Scenario: A member's highlights and notes are their own
    Given a member who highlighted passages of a book in the library
    When another member reads the same file
    Then they see none of those highlights and cannot change or remove them

  @books/read-aloud @web
  Scenario: A reader has the book read aloud by the browser's voice
    Given a member reading an EPUB, MOBI, AZW3 or FB2 in a browser that can speak
    When they ask for the book to be read aloud
    Then it is read from the page they are on, sentence by sentence, each sentence marked and kept on screen
    And it reads on into the next chapter
    And they can pause, go back or forward a paragraph, change the pace and stop

  @books/book-scripts-blocked @web
  Scenario: A book's own scripts never run in the reader
    Given an EPUB from the library whose pages carry scripts
    When a member reads it in the browser
    Then its text shows and none of its scripts runs

  @books/listen @web
  Scenario: An audiobook is listened to by chapter, with speed and a sleep timer
    Given an audiobook in the library
    When a member plays it from the book page
    Then it plays in the mini player from where they stopped, which keeps playing on another page
    And they can jump to a chapter, change the speed and set a sleep timer for some minutes or the end of the chapter

  @books/get-whole @usecase
  Scenario: A book is asked for whole, in each format a release is found in
    Given a book the drive does not hold
    When a member chooses Request on the book page
    Then one request is made for the book, which every member sees on the book page
    And the ebook is searched for, and the audiobook when no ebook is found, each preferring the format the rules name
    And once a format arrives the request is done, and the format still missing is looked for until a month after
    And each format's files are filed under Ebooks or Audiobooks/Author/Title (Year)

  @books/empty-library-discover @web
  Scenario: An empty Books library opens Discover instead
    Given the drive holds no books
    When a member opens Books
    Then they are taken to the Discover tab

  @books/discover-rails-and-grid @web
  Scenario: Discover shows book charts as rails, and becomes a grid once a chart, subject or language is chosen
    Given a member on the Books Discover tab
    When it opens
    Then it shows Open Library's trending books, the books the member is reading, Douban's new books and Top 250, a tile for each subject and each subject's books as rails, each with a link to see all of it
    And a member whose browser's first language is Chinese sees Douban's lists first
    And every book opens its clean address at once, and a book the drive holds says where the member is in it
    And choosing a chart, a subject, a language or a period replaces the rails with one grid, kept in the address, and clearing the filters brings the rails back

  @books/douban-charts @usecase
  Scenario: Douban's Top 250 and new books are charts read from AirMeta's warmed lists
    Given Douban Book is turned on
    When a member opens Douban's Top 250 or new books (新书速递)
    Then each book is listed with its cover in Douban's order, at its Douban id, without waiting on a match to Open Library
    And while Douban Book is turned off the lists are not read and Discover leaves them out

  @books/edition-facts @usecase
  Scenario: A book shows what Douban Book and Google Books know of its editions
    Given a book whose editions' ISBNs Douban Book or Google Books know
    When a member opens it
    Then it shows a reader score with how many rated it, the page count, publisher, translators and series, and a description when Open Library has none
    And a member reading in Chinese sees the Chinese title and Douban's description, from the edition in their script (simplified or traditional), found by title on Douban when Open Library lists no such edition

  @books/search-in-chinese @usecase
  Scenario: A book search in Chinese also searches Douban Book
    Given a member searches books with Chinese, Japanese or Korean characters
    When the results load
    Then the books Douban Book finds are listed with their covers, each work once, alongside Open Library's
    And a Douban book Open Library also has opens as Open Library's work

  @books/clean-address @web
  Scenario: Books have one clean address
    Given a book Open Library holds as a work
    When a member opens it from Discover, search, Saved, Library, a request, a download or the player
    Then its address is /books/<Open Library work id>, with no provider prefix
    And /books/<ISBN> and /books/douban-<Douban id> open AirMeta's Open Library work for that book in place of the address they were opened at

  @books/not-in-open-library @api
  Scenario: A book Open Library does not know has its own page and can be got and read
    Given a book AirMeta finds no Open Library work for
    When a member opens it by its ISBN, or by its Douban id when it has no ISBN
    Then its page shows what Douban Book or Google Books knows of it at /books/<ISBN-13>
    And it can be saved, requested, filed into Books › Library under that ISBN and read with its place kept

  @books/author-page @usecase
  Scenario: An author has a page with their photo, biography and books
    Given an author Open Library holds, or a Douban author
    When a member opens /books/authors/<Open Library author id> or /books/authors/douban-<Douban author id>
    Then the page shows their photo, life years and a biography from Wikipedia through their Wikidata item, or from their Douban person page (first for a member reading in Chinese)
    And their works are listed, each showing whether the library holds it or is getting it, and can be narrowed to those held or missing
    And the works the library neither holds nor is getting can be requested together, which follows the author as well
    And a Douban author AirMeta maps to an Open Library author opens that author's page in place of the address they were opened at

  @books/author-by-id @usecase
  Scenario: Authors are told apart by their ids, never by their names
    Given two authors who share a name
    When a member opens a book by one of them, clicks the author's name, or reads "More by" on its page
    Then the author's page and the works listed are that author's alone, read by the author's id
    And a held book counts as theirs only when its Open Library work is among their works or its Douban page credits their Douban id

  @books/author-follow @usecase
  Scenario: Following an author tells of their new books, or requests them
    Given a member follows an author, to be told of new books or to have them requested
    When the follow is checked, once a day, reading the author's works newest first (Open Library's, or Douban's for a Douban author)
    Then each work first published in the year of the follow or later that was not out at the follow's first check is new
    And a follow that tells counts the new books and tells the member of them in one message
    And an automatic follow requests each new book whole as the member, under approval and the weekly quota, and tells the member of each new book it requested
    And with every book asked for, their earlier works are requested as well
    And a work the member asked for before, or the library holds in any format, is not requested again

  @books/followed-authors @web
  Scenario: An author is followed from their page, and listed in Books › Saved
    Given a member on an author's page
    When they choose Follow (关注)
    Then they choose between being told of new books, the default, and having them requested
    When they open Books › Saved › Authors
    Then each followed author is listed with their photo and how many new books a follow that tells has, or what a requesting follow gets, and opens their page
    And there, as on the author's page, the follow can be changed or stopped, and stopping it withdraws its requests that have not started downloading

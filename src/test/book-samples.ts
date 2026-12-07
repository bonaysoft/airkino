const encoder = new TextEncoder()

const page = (title: string, body: string, head = '') =>
  `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title>${head}</head><body>${body}</body></html>`

export function sampleEpub(): Uint8Array {
  const longText = Array.from(
    { length: 60 },
    (_, i) => `<p>Second chapter paragraph ${i + 1}, long enough to fill the page with words.</p>`,
  ).join('')
  return zip([
    ['mimetype', 'application/epub+zip'],
    [
      'META-INF/container.xml',
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ],
    [
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">airkino-e2e</dc:identifier><dc:title>Reader Sample</dc:title><dc:language>en</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml" properties="scripted"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="three" href="three.xhtml" media-type="application/xhtml+xml"/><item id="notes" href="notes.xhtml" media-type="application/xhtml+xml"/><item id="evil" href="evil.js" media-type="text/javascript"/></manifest>
<spine><itemref idref="one"/><itemref idref="two"/><itemref idref="three"/><itemref idref="notes" linear="no"/></spine></package>`,
    ],
    [
      'OEBPS/nav.xhtml',
      page(
        'Contents',
        '<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="one.xhtml">Chapter One</a></li><li><a href="two.xhtml">Chapter Two</a><ol><li><a href="three.xhtml">Chapter Three</a></li></ol></li></ol></nav>',
      ),
    ],
    [
      'OEBPS/one.xhtml',
      page(
        'One',
        `<p>First chapter text.</p><img src="missing.png" onerror="top.bookScript = 'handler'"/><script>top.bookScript = 'inline'</script>`,
        '<script src="evil.js"></script>',
      ),
    ],
    ['OEBPS/two.xhtml', page('Two', `<h1>Chapter Two</h1>${longText}`)],
    [
      'OEBPS/three.xhtml',
      page(
        'Three',
        '<h1>Chapter Three</h1><p>The keeper climbed to the lighthouse lamp.<a xmlns:epub="http://www.idpf.org/2007/ops" epub:type="noteref" href="notes.xhtml#n1">1</a></p>',
      ),
    ],
    [
      'OEBPS/notes.xhtml',
      page(
        'Notes',
        '<aside xmlns:epub="http://www.idpf.org/2007/ops" epub:type="footnote" id="n1"><p>The lamp burned whale oil.</p></aside>',
      ),
    ],
    ['OEBPS/evil.js', "top.bookScript = 'file'"],
  ])
}

export function samplePdf(): Uint8Array {
  const texts = ['Opening page of the sample.', 'The middle page mentions a lighthouse.', 'The closing page.']
  const objects: string[] = []
  const add = (body: string) => objects.push(body)
  add('<< /Type /Catalog /Pages 2 0 R /Outlines 3 0 R /PageMode /UseOutlines >>')
  add('<< /Type /Pages /Kids [7 0 R 9 0 R 11 0 R] /Count 3 >>')
  add('<< /Type /Outlines /First 4 0 R /Last 6 0 R /Count 3 >>')
  const titles = ['Opening', 'Middle', 'Closing']
  for (let i = 0; i < 3; i += 1) {
    const links = [i > 0 ? `/Prev ${4 + i - 1} 0 R` : '', i < 2 ? `/Next ${4 + i + 1} 0 R` : ''].join(' ')
    add(`<< /Title (${titles[i]}) /Parent 3 0 R ${links} /Dest [${7 + i * 2} 0 R /Fit] >>`)
  }
  for (let i = 0; i < 3; i += 1) {
    const stream = `BT /F1 18 Tf 72 700 Td (${texts[i]}) Tj ET`
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${8 + i * 2} 0 R /Resources << /Font << /F1 13 0 R >> >> >>`,
    )
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  }
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(out.length)
    out += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Uint8Array.from(out, (char) => char.charCodeAt(0))
}

export function sampleFb2(): Uint8Array {
  return encoder.encode(`<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><book-title>FB2 Sample</book-title><author><first-name>Air</first-name><last-name>Kino</last-name></author><lang>en</lang></title-info></description>
<body>
<section><title><p>Fiction Chapter One</p></title><p>The first FictionBook chapter begins here.</p></section>
<section><title><p>Fiction Chapter Two</p></title><p>The second FictionBook chapter mentions a harbour.</p></section>
</body>
</FictionBook>`)
}

export async function sampleCbz(): Promise<Uint8Array> {
  return zip([
    ['page-01.png', await pixel([200, 30, 30])],
    ['page-02.png', await pixel([30, 200, 30])],
    ['page-03.png', await pixel([30, 30, 200])],
  ])
}

async function pixel(rgb: [number, number, number]): Promise<Uint8Array> {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, 1)
  view.setUint32(4, 1)
  header.set([8, 2, 0, 0, 0], 8)
  const raw = await deflate(Uint8Array.from([0, ...rgb]))
  return concat([
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', raw),
    chunk('IEND', new Uint8Array(0)),
  ])
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = concat([encoder.encode(type), data])
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(body, 4)
  view.setUint32(8 + data.length, crc32(body))
  return out
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.slice()]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export function zip(files: Array<[string, string | Uint8Array]>): Uint8Array {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const [name, content] of files) {
    const data = typeof content === 'string' ? encoder.encode(content) : content
    const nameBytes = encoder.encode(name)
    const crc = crc32(data)
    const header = new Uint8Array(30)
    const local = new DataView(header.buffer)
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, data.length, true)
    local.setUint16(26, nameBytes.length, true)
    parts.push(header, nameBytes, data)
    const entry = new Uint8Array(46)
    const directory = new DataView(entry.buffer)
    directory.setUint32(0, 0x02014b50, true)
    directory.setUint16(4, 20, true)
    directory.setUint16(6, 20, true)
    directory.setUint32(16, crc, true)
    directory.setUint32(20, data.length, true)
    directory.setUint32(24, data.length, true)
    directory.setUint16(28, nameBytes.length, true)
    directory.setUint32(42, offset, true)
    central.push(entry, nameBytes)
    offset += header.length + nameBytes.length + data.length
  }
  const directory = concat(central)
  const end = new Uint8Array(22)
  const tail = new DataView(end.buffer)
  tail.setUint32(0, 0x06054b50, true)
  tail.setUint16(8, files.length, true)
  tail.setUint16(10, files.length, true)
  tail.setUint32(12, directory.length, true)
  tail.setUint32(16, offset, true)
  return concat([...parts, directory, end])
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

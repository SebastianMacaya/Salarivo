// Deliberately read only the OOXML parts needed for the selected table. Neither
// workbook relationships nor cell values are ever interpreted as network URLs.
export const importLimits = {
  file: 10 * 1024 * 1024, entries: 512, expanded: 32 * 1024 * 1024, xml: 4 * 1024 * 1024,
  cells: 40_000, rows: 3_000, columns: 80, characters: 1_000_000, pages: 32, milliseconds: 30_000,
};
export type SheetRow = { row: number; cells: string[]; numeric?: Set<number> };
export type Sheet = { rows: SheetRow[]; date1904: boolean; formulas: number };
const decoder = new TextDecoder('utf-8', { fatal: true });

function requirePart(valid: unknown): asserts valid {
  if (!valid) throw new Error('UNSUPPORTED_WORKBOOK');
}

function crc32(data: Uint8Array) {
  let crc = -1;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

// Bound *actual* inflated bytes even when the central directory understates
// the size. No extraction to a filesystem, ZIP64, encryption or nested archive.
export function workbookFiles(buffer: ArrayBuffer) {
  const data = new DataView(buffer);
  const u16 = (at: number) => data.getUint16(at, true);
  const u32 = (at: number) => data.getUint32(at, true);
  const nameAt = (at: number, length: number) => decoder.decode(new Uint8Array(buffer, at, length));
  requirePart(buffer.byteLength >= 22 && buffer.byteLength <= importLimits.file && u32(0) === 0x04034b50);
  let end = buffer.byteLength - 22;
  while (end > 0 && buffer.byteLength - end <= 65557 && u32(end) !== 0x06054b50) end--;
  requirePart(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === buffer.byteLength && !u32(end + 4));
  const count = u16(end + 10);
  let offset = u32(end + 16);
  requirePart(count > 0 && count <= importLimits.entries && u16(end + 8) === count && offset + u32(end + 12) === end);
  const directory = offset;
  const parts = new Map<string, { at: number; size: number; packed: number; method: number; crc: number }>();
  let expanded = 0;
  for (let i = 0; i < count; i++) {
    requirePart(u32(offset) === 0x02014b50 && !(u16(offset + 8) & 1));
    const method = u16(offset + 10);
    const crc = u32(offset + 16);
    const packed = u32(offset + 20);
    const size = u32(offset + 24);
    const length = u16(offset + 28);
    const local = u32(offset + 42);
    requirePart(length > 0 && length <= 256 && !u16(offset + 34));
    const name = nameAt(offset + 46, length);
    expanded += size;
    requirePart(expanded <= importLimits.expanded && !parts.has(name));
    requirePart(!/(?:^\/|\.\.|\\|:|\0|vbaProject|externalLinks|embeddings\/|activeX\/|macrosheets\/|\.bin$)/i.test(name));
    requirePart((method === 0 || method === 8) && u32(local) === 0x04034b50 && u16(local + 8) === method);
    requirePart(u16(local + 6) === u16(offset + 8) && u16(local + 26) === length && nameAt(local + 30, length) === name);
    const at = local + 30 + length + u16(local + 28);
    requirePart(at + packed <= directory);
    parts.set(name, { at, size, packed, method, crc });
    offset += 46 + length + u16(offset + 30) + u16(offset + 32);
  }
  requirePart(offset === end);

  return async (path: string) => {
    const part = parts.get(path);
    if (!part) return null;
    requirePart(part.size <= importLimits.xml);
    const input = buffer.slice(part.at, part.at + part.packed);
    const out = new Uint8Array(part.size);
    if (part.method === 8) {
      const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      let written = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          requirePart(written + value.byteLength <= part.size);
          out.set(value, written);
          written += value.byteLength;
        }
      } finally { await reader.cancel(); }
      requirePart(written === part.size);
    } else {
      requirePart(part.packed === part.size);
      out.set(new Uint8Array(input));
    }
    requirePart(crc32(out) === part.crc);
    const xml = decoder.decode(out);
    requirePart(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml));
    return xml;
  };
}

function elements(root: Element | Document, name: string) {
  return Array.from(root.getElementsByTagNameNS('*', name));
}

function parseXml(text: string | null, root: string) {
  requirePart(text);
  // Reject excessive markup before allocating the DOM. DTDs and external
  // stylesheets have already been rejected in the bounded archive reader.
  requirePart((text.match(/</g)?.length ?? 0) <= 240_000);
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  requirePart(doc.documentElement.localName === root && !doc.querySelector('parsererror'));
  return doc;
}

function cellText(root: Element) {
  return elements(root, 't').map((tag) => tag.textContent).join('');
}

export async function readWorkbook(buffer: ArrayBuffer) {
  const read = workbookFiles(buffer);
  const types = await read('[Content_Types].xml');
  requirePart(types?.includes('spreadsheetml.sheet.main+xml') && !/macroEnabled|vbaProject/i.test(types));
  const workbook = parseXml(await read('xl/workbook.xml'), 'workbook');
  const date1904 = /^(1|true)$/.test(elements(workbook, 'workbookPr')[0]?.getAttribute('date1904') ?? '');
  const relationships = parseXml(await read('xl/_rels/workbook.xml.rels'), 'Relationships');
  const paths = new Map<string, string>();
  for (const relation of elements(relationships, 'Relationship')) {
    requirePart(relation.getAttribute('TargetMode') !== 'External');
    const target = relation.getAttribute('Target')?.replace(/^\/xl\//, '');
    if (target && /^worksheets\/sheet\d+\.xml$/.test(target)) {
      const id = relation.getAttribute('Id');
      requirePart(id && !paths.has(id));
      paths.set(id, 'xl/' + target);
    }
  }
  const sheets = elements(workbook, 'sheet').flatMap((sheet, index) => {
    const path = paths.get(sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')
      ?? sheet.getAttribute('r:id') ?? '');
    const name = sheet.getAttribute('name');
    return name && path ? [{ index, name, path }] : [];
  });
  requirePart(sheets.length > 0 && sheets.length <= 100 && new Set(sheets.map(s => s.path)).size === sheets.length);
  const stringsXml = await read('xl/sharedStrings.xml');
  const strings = stringsXml ? elements(parseXml(stringsXml, 'sst'), 'si').map(cellText) : [];
  requirePart(strings.length <= importLimits.cells);

  async function open(index: number): Promise<Sheet> {
    const selected = sheets.find((item) => item.index === index);
    requirePart(selected);
    const sheet = parseXml(await read(selected.path), 'worksheet');
    const rows: SheetRow[] = [];
    let count = 0, characters = 0, formulas = 0, last = 0;
    const tables = elements(sheet, 'sheetData');
    requirePart(tables.length === 1);
    for (const row of Array.from(tables[0]!.children)) {
      if (row.localName !== 'row') continue;
      const position = Number(row.getAttribute('r') ?? (last + 1));
      requirePart(Number.isInteger(position) && position > last && position <= 1048576);
      last = position;
      const cells: string[] = [];
      const numeric = new Set<number>();
      let nextColumn = 0;
      for (const cell of Array.from(row.children)) {
        if (cell.localName !== 'c') continue;
        requirePart(++count <= importLimits.cells);
        const location = cell.getAttribute('r');
        const ref = location?.match(/^([A-Z]{1,3})(\d+)$/);
        requirePart(location === null || (ref && Number(ref[2]) === position));
        const column = ref ? [...ref[1]!].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1 : nextColumn;
        requirePart(column >= nextColumn);
        nextColumn = column + 1;
        // Ignore styled empty cells outside the table, never truncate actual data.
        const type = cell.getAttribute('t');
        const raw = elements(cell, 'v')[0]?.textContent ?? '';
        if (elements(cell, 'f').length) { formulas++; continue; }
        if (!raw && type !== 'inlineStr') continue;
        requirePart(column < importLimits.columns && cells[column] === undefined);
        if (!type || type === 'n') numeric.add(column);
        if (type === 's') requirePart(/^\d+$/.test(raw));
        const text = type === 's' ? strings[Number(raw)] : type === 'inlineStr' ? cellText(cell) : ['e','b'].includes(type ?? '') ? '' : raw;
        requirePart(typeof text === 'string' && text.length <= 32767 && (characters += text.length) <= importLimits.characters);
        cells[column] = text.trim();
      }
      if (cells.some(Boolean)) {
        requirePart(rows.length < importLimits.rows);
        rows.push({ row: position, cells, numeric });
      }
    }
    return { rows, date1904, formulas };
  }
  return { sheets, open };
}

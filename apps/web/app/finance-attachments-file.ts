// Limit memory before asking the browser to decode a photo. The worker still
// validates every resulting PDF, including those supplied directly by the user.
const maxPixels = 24_000_000;
const maxSide = 8192;
const outputSide = 2560;
const maxHeader = 256 * 1024;
const pdfType = 'application/pdf';
export class AttachmentError extends Error {}

function dimensions(header: DataView) {
  if (header.byteLength < 24) return;
  if (header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a &&
      header.getUint32(8) === 13 && header.getUint32(12) === 0x49484452) {
    return { type: 'image/png', width: header.getUint32(16), height: header.getUint32(20) };
  }
  if (header.getUint16(0) !== 0xffd8) return;
  // Skip bounded JPEG metadata segments until a supported start of frame.
  for (let offset = 2; offset + 8 < header.byteLength;) {
    if (header.getUint8(offset) !== 0xff) return;
    const marker = header.getUint8(offset + 1);
    if (marker === 0xff) { offset++; continue; }
    const length = header.getUint16(offset + 2);
    if (length < 2 || marker === 0xda || marker === 0xd9) return;
    if (marker >= 0xc0 && marker <= 0xc2 && length >= 8) {
      return { type: 'image/jpeg', width: header.getUint16(offset + 7), height: header.getUint16(offset + 5) };
    }
    offset += length + 2;
  }
}

// One page, one freshly encoded raster and no source filename or metadata.
// All literal segments are ASCII so their lengths are the exact PDF byte offsets.
function photoPdf(jpeg: Blob, width: number, height: number) {
  const parts: BlobPart[] = [];
  const offsets = ['0000000000 65535 f '];
  let size = 0;
  function write(part: string | Blob) {
    parts.push(part);
    size += typeof part === 'string' ? part.length : part.size;
  }
  function object(...content: (string | Blob)[]) {
    offsets.push(String(size).padStart(10, '0') + ' 00000 n ');
    write((offsets.length - 1) + ' 0 obj\n');
    content.forEach(write);
    write('\nendobj\n');
  }
  const scale = 842 / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const paint = 'q\n' + w + ' 0 0 ' + h + ' 0 0 cm\n/F Do\nQ\n';
  write('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + w + ' ' + h + '] /Resources << /XObject << /F 4 0 R >> >> /Contents 5 0 R >>');
  object('<< /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width ' + width +
    ' /Height ' + height + ' /Filter /DCTDecode /Length ' + jpeg.size + ' >>\nstream\n', jpeg, '\nendstream');
  object('<< /Length ' + paint.length + ' >>\nstream\n', paint, 'endstream');
  const xref = size;
  write('xref\n0 ' + offsets.length + '\n' + offsets.join('\n') + '\ntrailer\n<< /Size ' +
    offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new File(parts, 'adjunto.pdf', { type: pdfType });
}

function checkSize(file: File, maxBytes: number) {
  if (!file.size || file.size > maxBytes) throw new AttachmentError('Revisá el tamaño del archivo y volvé a elegirlo.');
}

export async function attachmentFile(file: File, maxBytes: number) {
  checkSize(file, maxBytes);
  const header = new DataView(await file.slice(0, maxHeader).arrayBuffer());
  if (header.byteLength >= 5 && header.getUint32(0) === 0x25504446 && header.getUint8(4) === 0x2d) {
    return new File([file], 'adjunto.pdf', { type: pdfType });
  }
  const image = dimensions(header);
  if (!image) throw new AttachmentError('Elegí un PDF, JPG o PNG válido.');
  if (!image.width || !image.height || Math.max(image.width, image.height) > maxSide || image.width * image.height > maxPixels) {
    throw new AttachmentError('La foto es demasiado grande. Usá una imagen de hasta 24 megapíxeles y 8192 píxeles por lado.');
  }
  const photo = await createImageBitmap(file.slice(0, file.size, image.type)).catch(() => null);
  if (!photo) throw new AttachmentError('No pudimos abrir la foto. Probá con otra imagen o un PDF.');
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, outputSide / Math.max(photo.width, photo.height));
    canvas.width = Math.max(1, Math.round(photo.width * scale));
    canvas.height = Math.max(1, Math.round(photo.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new AttachmentError('No pudimos convertir la foto. Elegí un PDF.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (jpeg?.type !== 'image/jpeg') throw new AttachmentError('No pudimos convertir la foto. Elegí un PDF.');
    const pdf = photoPdf(jpeg, canvas.width, canvas.height);
    checkSize(pdf, maxBytes);
    return pdf;
  } finally {
    photo.close();
    canvas.width = canvas.height = 0;
  }
}

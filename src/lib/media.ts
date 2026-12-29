// Bounded ISO BMFF inspection. Read the index, offsets and first AVC sample
// header from R2. Pages never downloads or decodes the entire video.
export interface MediaInfo {
  mime: "video/mp4" | "video/quicktime";
  width: number;
  height: number;
  duration: number;
  fps: number;
  codec: "h264";
  videoBitrate: number;
  audio: "aac" | null;
  audioRate: number;
  audioChannels: number;
  audioBitrate: number;
  fastStart: boolean;
}

export class InvalidMedia extends Error {}
const FORMAT_ERROR = "Use a complete, non-fragmented H.264 MP4 or MOV with optional AAC audio.";

function check(value: unknown, message = FORMAT_ERROR): asserts value {
  if (!value) throw new InvalidMedia(message);
}

function fourCC(data: DataView, offset: number) {
  return String.fromCharCode(...new Uint8Array(data.buffer, data.byteOffset + offset, 4));
}

function box(data: DataView, available: number) {
  const size = data.getUint32(0);
  const header = size === 1 ? 16 : 8;
  const length = size === 1 ? Number(data.getBigUint64(8)) : size || available;
  check(length >= header && length <= available);
  return { type: fourCC(data, 4), header, length };
}

function children(data: DataView, start = 0) {
  const result: { type: string; body: DataView }[] = [];
  while (start < data.byteLength) {
    check(result.length < 256);
    const remaining = data.byteLength - start;
    const view = new DataView(data.buffer, data.byteOffset + start, remaining);
    const { type, header, length } = box(view, remaining);
    result.push({ type, body: new DataView(view.buffer, view.byteOffset + header, length - header) });
    start += length;
  }
  return result;
}

function child(data: DataView, type: string, start = 0) {
  const found = children(data, start).find(b => b.type === type);
  check(found);
  return found.body;
}

// Both 'mvhd' and 'mdhd' use this version-dependent timescale and duration.
function seconds(data: DataView) {
  const wide = data.getUint8(0) === 1;
  const scale = data.getUint32(wide ? 20 : 12);
  const duration = (wide ? Number(data.getBigUint64(24)) : data.getUint32(16)) / scale;
  check(Number.isFinite(duration) && duration > 0);
  return duration;
}

interface Extent { start: number; end: number }
function sampleStats(table: DataView, mdat: Extent) {
  const sizes = child(table, "stsz");
  const fixed = sizes.getUint32(4);
  const samples = sizes.getUint32(8);
  let bytes = fixed * samples;
  if (!fixed) {
    check(12 + samples * 4 <= sizes.byteLength);
    for (let i = 0; i < samples; i++) bytes += sizes.getUint32(12 + i * 4);
  }
  check(samples && bytes >= samples && bytes <= mdat.end - mdat.start);
  const offsets = children(table).find(b => b.type === "stco" || b.type === "co64");
  check(offsets);
  const count = offsets.body.getUint32(4);
  const wide = offsets.type === "co64";
  check(count && count <= samples && 8 + count * (wide ? 8 : 4) <= offsets.body.byteLength);
  let first = 0;
  for (let i = 0; i < count; i++) {
    const offset = wide ? Number(offsets.body.getBigUint64(8 + i * 8)) : offsets.body.getUint32(8 + i * 4);
    check(offset >= mdat.start && offset < mdat.end);
    if (!i) first = offset;
  }
  return { samples, bytes, first, firstSize: fixed || sizes.getUint32(12) };
}

function parseIndex(moov: DataView, mdat: Extent, mime: MediaInfo["mime"], fastStart: boolean) {
  const info: MediaInfo = {
    mime, fastStart, duration: seconds(child(moov, "mvhd")),
    width: 0, height: 0, fps: 0, codec: "h264", videoBitrate: 0,
    audio: null, audioRate: 0, audioChannels: 0, audioBitrate: 0,
  };
  let sample: { first: number; firstSize: number; prefix: number } | undefined;
  let payloadBytes = 0;
  for (const track of children(moov).filter(b => b.type === "trak")) {
    const media = child(track.body, "mdia");
    const kind = fourCC(child(media, "hdlr"), 8);
    if (kind !== "vide" && kind !== "soun") continue;
    const table = child(child(media, "minf"), "stbl");
    const description = child(table, "stsd");
    check(description.getUint32(4) === 1);
    const entry = children(description, 8)[0];
    check(entry);
    const duration = seconds(child(media, "mdhd"));
    const stats = sampleStats(table, mdat);
    payloadBytes += stats.bytes;
    const bitrate = Math.round(stats.bytes * 8 / duration);
    if (kind === "vide") {
      check(!sample && (entry.type === "avc1" || entry.type === "avc3"));
      const config = child(entry.body, "avcC", 78);
      check(config.getUint8(0) === 1 && config.byteLength > 6);
      sample = { first: stats.first, firstSize: stats.firstSize, prefix: (config.getUint8(4) & 3) + 1 };
      const tkhd = child(track.body, "tkhd");
      const matrix = tkhd.getUint8(0) === 1 ? 52 : 40;
      const rotated = tkhd.getInt32(matrix) === 0 && tkhd.getInt32(matrix + 4) !== 0;
      info.width = entry.body.getUint16(rotated ? 26 : 24);
      info.height = entry.body.getUint16(rotated ? 24 : 26);
      info.videoBitrate = bitrate;
      info.fps = stats.samples / duration;
      info.duration = Math.max(info.duration, duration);
    } else {
      check(!info.audio && entry.type === "mp4a");
      const version = entry.body.getUint16(8);
      check(version === 0 || version === 1);
      const extra = children(entry.body, version === 0 ? 28 : 44);
      const esds = extra.find(b => b.type === "esds")?.body ??
        extra.flatMap(b => b.type === "wave" ? children(b.body) : []).find(b => b.type === "esds")?.body;
      check(esds && esds.getUint8(4) === 3);
      // Elementary stream descriptor with an optional variable-length size.
      let p = 5;
      while (esds.getUint8(p++) & 128) check(p <= 8);
      p += 2;
      const flags = esds.getUint8(p++);
      if (flags & 128) p += 2;
      if (flags & 64) p += 1 + esds.getUint8(p);
      if (flags & 32) p += 2;
      check(esds.getUint8(p++) === 4);
      while (esds.getUint8(p++) & 128) check(p < 300);
      check([0x40, 0x66, 0x67, 0x68].includes(esds.getUint8(p)));
      info.audio = "aac";
      info.audioChannels = entry.body.getUint16(16);
      info.audioRate = entry.body.getUint16(24);
      check(info.audioChannels && info.audioRate);
      info.audioBitrate = bitrate;
    }
  }
  check(sample && info.width && info.height && payloadBytes <= mdat.end - mdat.start);
  return { info, sample };
}

export async function inspectMedia(bucket: R2Bucket, object: R2Object): Promise<MediaInfo> {
  async function read(offset: number, length: number) {
    check(length > 0 && offset + length <= object.size);
    const part = await bucket.get(object.key, { range: { offset, length }, onlyIf: { etagMatches: object.etag } });
    if (!part || !("body" in part) || !part.body) throw new Error("Stored object changed.");
    const data = await part.arrayBuffer();
    check(data.byteLength === length);
    return new DataView(data);
  }
  try {
    let mime: MediaInfo["mime"] | undefined;
    let moov: Extent | undefined, mdat: Extent | undefined;
    let count = 0;
    for (let pos = 0; pos < object.size;) {
      check(++count <= 20);
      const remaining = object.size - pos;
      const data = await read(pos, Math.min(remaining, 16));
      const { type, length, header } = box(data, remaining);
      const extent = { start: pos + header, end: pos + length };
      if (pos === 0) {
        check(type === "ftyp" && header === 8 && length >= 16);
        const brand = fourCC(data, header);
        check(/^(qt  |iso[m0-9]|mp4[12]|avc1|M4V |MSNV)$/.test(brand));
        mime = brand === "qt  " ? "video/quicktime" : "video/mp4";
      } else if (type === "moov") {
        check(!moov && length <= 8 * 1024 * 1024, "Re-export this video with a single movie index up to 8 MiB.");
        moov = extent;
      } else if (type === "mdat") {
        check(!mdat);
        mdat = extent;
      } else check(type !== "moof");
      pos += length;
    }
    check(mime && moov && mdat);
    const { info, sample } = parseIndex(await read(moov.start, moov.end - moov.start), mdat, mime, moov.start < mdat.start);
    check(sample.firstSize > sample.prefix && sample.first + sample.firstSize <= mdat.end);
    const nal = await read(sample.first, sample.prefix + 1);
    let size = 0;
    for (let i = 0; i < sample.prefix; i++) size = size * 256 + nal.getUint8(i);
    const type = nal.getUint8(sample.prefix);
    check(size && size + sample.prefix <= sample.firstSize && type > 0 && type < 128 && (type & 31));
    return info;
  } catch (e) {
    if (e instanceof RangeError) throw new InvalidMedia(FORMAT_ERROR);
    throw e;
  }
}

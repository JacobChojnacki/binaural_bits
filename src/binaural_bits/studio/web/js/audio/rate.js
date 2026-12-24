// Finds the sample rate in the first bytes of a file.
//
// Browsers convert every song to one rate while decoding and do not say what it was before.
// Saving at the song's own rate keeps it as it is.

const LOWEST = 32000; // below, a file may hold only half of the rate it is played at
const HIGHEST = 192000;

/** @param {DataView} file @param {number} at @param {string} word */
function says(file, at, word) {
  if (at < 0 || at + word.length > file.byteLength) return false;
  return [...word].every((letter, i) => file.getUint8(at + i) === letter.charCodeAt(0));
}

/** @type {((file: DataView) => number | undefined)[]} */
const READERS = [wav, flac, ogg, mp4, mp3];

/**
 * @param {ArrayBuffer} bytes A whole audio file.
 * @returns {number | undefined} Nothing for unknown formats and unusual rates.
 */
export function sampleRateOf(bytes) {
  const file = new DataView(bytes);
  for (const read of READERS) {
    try {
      const rate = read(file);
      if (rate) return rate >= LOWEST && rate <= HIGHEST ? rate : undefined;
    } catch {
      return undefined; // the file ends too early
    }
  }
  return undefined;
}

function wav(file) {
  if (!says(file, 0, "RIFF") || !says(file, 8, "WAVE")) return undefined;
  for (let at = 12; at < file.byteLength; ) {
    if (says(file, at, "fmt ")) return file.getUint32(at + 12, true);
    const size = file.getUint32(at + 4, true);
    at += 8 + size + (size % 2);
  }
  return undefined;
}

function flac(file) {
  const start = afterTag(file);
  // The rate is a number of 20 bits in the first block, which always describes the stream.
  return says(file, start, "fLaC") ? file.getUint32(start + 18) >>> 12 : undefined;
}

function ogg(file) {
  if (!says(file, 0, "OggS")) return undefined;
  const packet = 27 + file.getUint8(26);
  if (says(file, packet, "OpusHead")) return 48000; // Opus always plays at this rate
  return says(file, packet + 1, "vorbis") ? file.getUint32(packet + 12, true) : undefined;
}

function mp4(file) {
  if (!says(file, 4, "ftyp")) return undefined;
  for (let at = 0; at < file.byteLength; ) {
    let size = file.getUint32(at);
    if (size === 1) size = Number(file.getBigUint64(at + 8));
    if (size < 8) return undefined;
    if (says(file, at + 4, "moov")) {
      const end = Math.min(at + size, file.byteLength);
      for (let i = at + 8; i < end; i++) if (says(file, i, "mp4a")) return file.getUint16(i + 28);
      return undefined;
    }
    at += size;
  }
  return undefined;
}

const MPEG_RATES = [44100, 48000, 32000];

function mp3(file) {
  const start = afterTag(file);
  const end = Math.min(file.byteLength - 4, start + 65536);
  for (let at = start; at < end; at++) {
    const header = file.getUint32(at);
    const [version, layer, bitrate, rate] = [
      (header >>> 19) & 3,
      (header >>> 17) & 3,
      (header >>> 12) & 15,
      (header >>> 10) & 3,
    ];
    if (header >>> 21 !== 0x7ff || version === 1 || layer !== 1 || bitrate === 0 || bitrate === 15 || rate === 3)
      continue;
    return MPEG_RATES[rate] / { 3: 1, 2: 2, 0: 4 }[version];
  }
  return undefined;
}

/** Where the sound begins, after an ID3 tag with the title and the cover. */
function afterTag(file) {
  if (!says(file, 0, "ID3")) return 0;
  const size = [6, 7, 8, 9].reduce((sum, at) => (sum << 7) | (file.getUint8(at) & 127), 0);
  return 10 + size;
}

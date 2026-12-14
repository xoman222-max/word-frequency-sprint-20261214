// Fastest Top-10 Word Frequency Sprint in Node.
//
// Reads the single test file in /input, counts lowercase a-z words separated
// by whitespace, and writes the ten most frequent words to /output as
// "<word> <count>" lines, count descending, ties in ascending byte order.
//
// Approach, tuned for 0.8-4 MB inputs where CPU time is the score:
// - One pass over the raw bytes; no string is allocated per word.
// - Words of 1-3 letters (only 18,278 exist) count into a direct-indexed
//   array, so the short-word-heavy tests never touch the hash table.
// - Longer words go into an open-addressing hash table whose slots are
//   interleaved in one Int32Array: [start+1, length, packed, hash, count].
//   "packed" holds the last six letters at five bits each, so for words up
//   to six letters (packed, length) is the word itself and a hit needs no
//   byte comparison; longer words compare the bytes the pack does not
//   cover. The hash mixes every byte, so long words sharing a long prefix
//   still land in different slots, and a hit is only counted after the
//   word itself matches - never on hash alone.
// - The top ten is selected with a count histogram: find the 10th-place
//   cutoff count, take everything above it, and keep only the smallest
//   few of the words tied at the cutoff (compared as bytes in place).

const fs = require('node:fs');

// The grader mounts the case at /input and /output and names those
// directories in the environment; fall back to the mount points.
const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const inputName = fs.readdirSync(inputDir)[0];
const buf = fs.readFileSync(inputDir + '/' + inputName);
const n = buf.length;

// Direct counts for 1-3 letter words: index by base-26 value with an
// offset per length (0..25, 26..701, 702..18277). shortStarts remembers
// where each such word first occurred so it can be compared and printed
// from the input bytes like any other word.
const shortCounts = new Int32Array(18278);
const shortStarts = new Int32Array(18278);
const shortSeen = [];

// Hash table for words of 4+ letters, sized from the input length and
// grown (rehashing from the stored hashes) if it ever fills past 70%.
// n/10 was the fastest sizing across local benchmarks (prose, many-distinct
// and short-word inputs): smaller tables probe in cache, and even the
// 88k-distinct case stays under the grow threshold.
let cap = 1024;
while (cap < n / 10) cap <<= 1;
let mask = cap - 1;
let tab = new Int32Array(cap * 5);
let used = new Int32Array(cap); // slot offsets of occupied entries
let usedN = 0;

function grow() {
  const old = tab;
  cap <<= 1;
  mask = cap - 1;
  tab = new Int32Array(cap * 5);
  used = new Int32Array(cap);
  usedN = 0;
  for (let i = 0; i < old.length; i += 5) {
    if (!old[i]) continue;
    const h = old[i + 3];
    let j = ((h ^ (h >>> 16)) & mask) * 5;
    while (tab[j]) {
      j += 5;
      if (j >= tab.length) j = 0;
    }
    tab[j] = old[i];
    tab[j + 1] = old[i + 1];
    tab[j + 2] = old[i + 2];
    tab[j + 3] = h;
    tab[j + 4] = old[i + 4];
    used[usedN++] = j;
  }
}

let i = 0;
while (i < n) {
  let c = buf[i];
  if (c < 97 || c > 122) {
    i++;
    continue;
  }
  const s = i;
  let h = 0;
  let p = 0;
  do {
    h = (Math.imul(h, 39) ^ c) | 0;
    p = (p << 5) | (c - 97);
    i++;
    if (i >= n) break;
    c = buf[i];
  } while (c >= 97 && c <= 122);
  const len = i - s;
  if (i < n) i++; // step over one separator; runs of them loop above

  if (len <= 3) {
    let idx;
    if (len === 1) idx = buf[s] - 97;
    else if (len === 2) idx = 26 + (buf[s] - 97) * 26 + (buf[s + 1] - 97);
    else idx = 702 + ((buf[s] - 97) * 26 + (buf[s + 1] - 97)) * 26 + (buf[s + 2] - 97);
    if (++shortCounts[idx] === 1) {
      shortSeen.push(idx);
      shortStarts[idx] = s;
    }
    continue;
  }

  let j = ((h ^ (h >>> 16)) & mask) * 5;
  for (;;) {
    const st = tab[j];
    if (!st) {
      tab[j] = s + 1;
      tab[j + 1] = len;
      tab[j + 2] = p;
      tab[j + 3] = h;
      tab[j + 4] = 1;
      used[usedN++] = j;
      if (usedN > cap * 0.7) grow();
      break;
    }
    if (tab[j + 3] === h && tab[j + 1] === len && tab[j + 2] === p) {
      if (len <= 6) {
        tab[j + 4]++;
        break;
      }
      // Packed covers the last six letters; compare the rest.
      const o = st - 1;
      let k = 0;
      const lim = len - 6;
      while (k < lim && buf[o + k] === buf[s + k]) k++;
      if (k === lim) {
        tab[j + 4]++;
        break;
      }
    }
    j += 5;
    if (j >= tab.length) j = 0;
  }
}

// Flatten every distinct word into [start, length, count] triples.
const m = usedN + shortSeen.length;
const cand = new Int32Array(m * 3);
let t = 0;
for (const idx of shortSeen) {
  cand[t++] = shortStarts[idx];
  cand[t++] = idx < 26 ? 1 : idx < 702 ? 2 : 3;
  cand[t++] = shortCounts[idx];
}
for (let u = 0; u < usedN; u++) {
  const j = used[u];
  cand[t++] = tab[j] - 1;
  cand[t++] = tab[j + 1];
  cand[t++] = tab[j + 4];
}

// Histogram of counts to find the cutoff count for 10th place.
let maxCount = 0;
for (let a = 0; a < m; a++) {
  const c = cand[a * 3 + 2];
  if (c > maxCount) maxCount = c;
}
const hist = new Int32Array(maxCount + 1);
for (let a = 0; a < m; a++) hist[cand[a * 3 + 2]]++;
let above = 0;
let cutoff = 1;
for (let c = maxCount; c >= 1; c--) {
  if (above + hist[c] >= 10) {
    cutoff = c;
    break;
  }
  above += hist[c];
  cutoff = c;
}
const needTie = m === 0 ? 0 : Math.min(10 - above, hist[cutoff]);

// Byte-wise word comparison between two candidates, prefix first.
function cmpWord(a, b) {
  const sa = cand[a * 3];
  const la = cand[a * 3 + 1];
  const sb = cand[b * 3];
  const lb = cand[b * 3 + 1];
  const lim = la < lb ? la : lb;
  for (let k = 0; k < lim; k++) {
    const d = buf[sa + k] - buf[sb + k];
    if (d) return d;
  }
  return la - lb;
}

const picked = []; // count above the cutoff: always in
const ties = []; // smallest needTie words at the cutoff, ascending
for (let a = 0; a < m; a++) {
  const c = cand[a * 3 + 2];
  if (c > cutoff) {
    picked.push(a);
  } else if (c === cutoff && needTie > 0) {
    if (ties.length === needTie && cmpWord(a, ties[needTie - 1]) > 0) continue;
    let q = ties.length;
    while (q > 0 && cmpWord(ties[q - 1], a) > 0) q--;
    ties.splice(q, 0, a);
    if (ties.length > needTie) ties.length = needTie;
  }
}

const out = picked
  .concat(ties)
  .map((a) => [buf.toString('latin1', cand[a * 3], cand[a * 3] + cand[a * 3 + 1]), cand[a * 3 + 2]]);
out.sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));

const id = inputName.endsWith('.in') ? inputName.slice(0, -3) : inputName;
fs.writeFileSync(
  outputDir + '/' + id + '.out',
  out.length ? out.map(([w, c]) => w + ' ' + c).join('\n') + '\n' : ''
);

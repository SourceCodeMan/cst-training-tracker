'use strict';
// Paper score sheet -> rows. The fallback for a night when the app can't be used: the range officer
// writes on the clipboard sheet, the admin photographs it, and Claude reads the photo into rows the
// admin checks, downloads, combines, and imports through the normal results CSV import.
// Nothing is saved or imported here.
//
// Off unless ANTHROPIC_API_KEY is set (a Claude Console API key). The photo, the course names and
// the roster names (to help read handwriting) are sent to Anthropic's API.
const Anthropic = require('@anthropic-ai/sdk');
const AnthropicClient = Anthropic.default || Anthropic;

const MODEL = 'claude-opus-5-5';
const MEDIA = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const num = { type: ['number', 'null'] }, int = { type: ['integer', 'null'] }, txt = { type: ['string', 'null'] };
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['evening_date', 'layout', 'notes', 'rows'],
  properties: {
    evening_date: { ...txt, description: 'Date written on the sheet as YYYY-MM-DD, or null' },
    layout: { type: 'string', enum: ['one_run_per_line', 'one_shooter_per_line', 'mixed', 'unreadable'] },
    notes: { type: 'string', description: 'Anything the admin should know about the sheet as a whole' },
    rows: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['name', 'church', 'course', 'raw_time', 'procedurals', 'points_down', 'unsure', 'note'],
        properties: {
          name: { type: 'string' }, church: txt, course: txt, raw_time: num, procedurals: int, points_down: int,
          unsure: { type: 'array', items: { type: 'string', enum: ['name', 'church', 'course', 'raw_time', 'procedurals', 'points_down'] }, description: 'Fields you could not read with confidence' },
          note: txt,
        },
      },
    },
  },
};

function prompt({ courses, roster }) {
  return `This is a photo of a paper score sheet from one evening at a shooting range training class (for example a business, church or agency safety team).
Read every run on it into rows: one row per run (one time on one course by one shooter).

How these sheets are filled in varies:
- Sometimes each line is one run: a name, a course, a raw time, procedurals and points down.
- Sometimes each line is one shooter, with several runs written across the line (several times, each maybe with its own course, procedurals or points down). Make one row per run, repeating the name.
- Columns may be unlabelled, crossed out or squeezed in. Use what the sheet itself shows to decide what each number is.

Courses on this program (use these names exactly when the sheet matches one): ${courses.join(', ')}.
People on the roster (handwriting is often hard to read; prefer one of these spellings when it is clearly the same person, otherwise write what the sheet says): ${roster.slice(0, 400).join('; ')}.

Rules:
- raw_time is the time in seconds as written, before penalties. Do not add penalties.
- procedurals and points_down are counts; use 0 when the sheet shows the column empty for that run, null when you can't tell.
- If a run's course isn't written but the line or column makes it clear, fill it in; otherwise null.
- Put a field in "unsure" whenever you are guessing at it. Never invent runs that are not on the sheet.
- Skip header lines, totals and blank lines.`;
}

function makeSheetReader({ apiKey = process.env.ANTHROPIC_API_KEY, client = null } = {}) {
  const c = client || (apiKey ? new AnthropicClient({ apiKey }) : null);
  return {
    enabled: !!c,
    /** imageB64: base64 (no data: prefix). Returns { evening_date, layout, notes, rows }. */
    async read(imageB64, mediaType, ctx) {
      if (!c) throw new Error('Reading photos is not switched on (no ANTHROPIC_API_KEY).');
      if (!MEDIA.includes(mediaType)) throw new Error('Send a JPEG, PNG, WebP or GIF photo');
      const response = await c.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default', // if a safety check declines the photo, the API retries on a suitable model
        output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageB64 } },
          { type: 'text', text: prompt(ctx) },
        ] }],
      });
      if (response.stop_reason === 'refusal') throw new Error('The photo could not be read. Try a clearer photo, or type the sheet in by hand.');
      if (response.stop_reason === 'max_tokens') throw new Error('The sheet has too much on it to read in one go. Photograph it in two halves.');
      const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      try { return JSON.parse(text); } catch { throw new Error('The reply could not be understood. Try again.'); }
    },
  };
}

module.exports = { makeSheetReader, SCHEMA, MODEL, MEDIA };

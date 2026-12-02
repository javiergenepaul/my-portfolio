/**
 * Seeds (or refreshes) the single MyPass Global experience row.
 *
 * Run:  pnpm seed:mypass-experience
 *
 * Why this exists instead of `pnpm seed:content`: that script clears and
 * re-inserts every content table, which would wipe any edits made in /admin.
 * This one only touches the MyPass rows in `experience` and
 * `resume_experience`, so it is safe to run against a live CMS.
 *
 * Idempotent — matched on company name, so a second run updates in place.
 * Uses the service-role key (bypasses RLS): CLI only, never shipped.
 */
import { createClient } from "@supabase/supabase-js";
import { messageStore } from "@/i18n/store";
import { en, ja, fil, ceb } from "@/i18n/locale";
import { translate } from "@/i18n/translate";
import { getExperience } from "@/config";
import { RESUME_EXPERIENCE } from "@/screens/2024/resume/resume-content";

const COMPANY = "MyPass Global";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key)
  throw new Error("Missing Supabase env — run via pnpm seed:mypass-experience");
const db = createClient(url, key, { auth: { persistSession: false } });

const LOCALES: Record<string, unknown> = { en, ja, fil, ceb };
type Loc = Record<string, string>;

/** Resolve one translation key into a { en, ja, fil, ceb } jsonb map. */
function localized(key: Parameters<typeof translate>[0]): Loc {
  const out: Loc = {};
  for (const [code, messages] of Object.entries(LOCALES)) {
    messageStore.init(code, messages as Record<string, unknown>);
    const v = translate(key);
    if (v) out[code] = v;
  }
  return out;
}

const isoDate = (d: unknown): string | null => {
  if (!d) return null;
  if (typeof d === "string") return d.slice(0, 10);
  const anyD = d as { format?: (f: string) => string };
  return typeof anyD.format === "function" ? anyD.format("YYYY-MM-DD") : null;
};

async function main() {
  console.log("Seeding MyPass Global experience →", url);

  // ── experience (portfolio about/timeline) ────────────────────────────────
  messageStore.init("en", en as Record<string, unknown>);
  const entry = getExperience().find((e) => e.subtitle === COMPANY);
  if (!entry) throw new Error(`No ${COMPANY} entry in getExperience()`);

  const row = {
    title: localized("about.experience.experience.mypass.title"),
    subtitle: localized("about.experience.experience.mypass.subtitle"),
    description: localized("about.experience.experience.mypass.description"),
    watermark_alt: localized("about.experience.experience.mypass.alt"),
    employment_type: entry.employmentType ?? null,
    start_date: isoDate(entry.startYear),
    end_date: entry.endYear === "present" ? "present" : isoDate(entry.endYear),
    is_work: entry.isWork ?? true,
    subtitle_url: entry.subtitleUrl ?? null,
    published: true,
    sort_order: 0,
  };

  const { data: existing, error: findErr } = await db
    .from("experience")
    .select("id")
    .eq("subtitle->>en", COMPANY)
    .maybeSingle();
  if (findErr) throw new Error(`experience lookup: ${findErr.message}`);

  if (existing) {
    const { error } = await db
      .from("experience")
      .update(row)
      .eq("id", existing.id);
    if (error) throw new Error(`experience update: ${error.message}`);
    console.log("  experience      updated in place");
  } else {
    // Newest role sorts first; push every other row down by one.
    const { data: others, error: othersErr } = await db
      .from("experience")
      .select("id, sort_order");
    if (othersErr) throw new Error(`experience read: ${othersErr.message}`);
    for (const o of others ?? []) {
      const { error } = await db
        .from("experience")
        .update({ sort_order: (o.sort_order ?? 0) + 1 })
        .eq("id", o.id);
      if (error) throw new Error(`experience reorder: ${error.message}`);
    }
    const { error } = await db.from("experience").insert(row);
    if (error) throw new Error(`experience insert: ${error.message}`);
    console.log(`  experience      inserted (${others?.length ?? 0} shifted)`);
  }

  // ── resume_experience (résumé / PDF) ─────────────────────────────────────
  const r = RESUME_EXPERIENCE.find((x) => x.company === COMPANY);
  if (!r) throw new Error(`No ${COMPANY} entry in RESUME_EXPERIENCE`);

  const resumeRow = {
    role: r.role,
    company: r.company,
    employment_type: r.employmentType,
    location: r.location,
    period: r.period,
    promotion: r.promotion ?? null,
    bullets: r.bullets,
    published: true,
    sort_order: 0,
  };

  const { data: existingR, error: findRErr } = await db
    .from("resume_experience")
    .select("id")
    .eq("company", COMPANY)
    .maybeSingle();
  if (findRErr)
    throw new Error(`resume_experience lookup: ${findRErr.message}`);

  if (existingR) {
    const { error } = await db
      .from("resume_experience")
      .update(resumeRow)
      .eq("id", existingR.id);
    if (error) throw new Error(`resume_experience update: ${error.message}`);
    console.log("  resume_exp      updated in place");
  } else {
    const { data: others, error: othersErr } = await db
      .from("resume_experience")
      .select("id, sort_order");
    if (othersErr)
      throw new Error(`resume_experience read: ${othersErr.message}`);
    for (const o of others ?? []) {
      const { error } = await db
        .from("resume_experience")
        .update({ sort_order: (o.sort_order ?? 0) + 1 })
        .eq("id", o.id);
      if (error) throw new Error(`resume_experience reorder: ${error.message}`);
    }
    const { error } = await db.from("resume_experience").insert(resumeRow);
    if (error) throw new Error(`resume_experience insert: ${error.message}`);
    console.log(`  resume_exp      inserted (${others?.length ?? 0} shifted)`);
  }

  console.log("Done.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

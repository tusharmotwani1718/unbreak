// Seeds demo users and a sample published exam into the local Supabase.
// Usage: bun run db:seed   (idempotent: safe to run again)
import { createClient } from "@supabase/supabase-js";
import type { Database, QuestionOption } from "@unbreak/shared";
import { seedImages } from "./seed-images";

const url = process.env.SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !secret) {
  console.error("Missing SUPABASE_URL / SUPABASE_SECRET_KEY in apps/web/.env.local (see .env.example).");
  process.exit(1);
}

const db = createClient<Database>(url, secret, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PASSWORD = "password123";
const USERS = [
  { email: "admin@unbreak.dev", fullName: "Exam Admin", role: "admin" as const },
  { email: "student@unbreak.dev", fullName: "Demo Student", role: "student" as const },
];

async function ensureUser(u: (typeof USERS)[number]): Promise<string> {
  const { data: list } = await db.auth.admin.listUsers();
  let id = list?.users.find((x) => x.email === u.email)?.id;

  if (!id) {
    const { data, error } = await db.auth.admin.createUser({
      email: u.email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: u.fullName },
    });
    if (error) throw error;
    id = data.user.id;
  }

  // The signup trigger always creates a student profile; the role is set here,
  // server-side, which is the only way anyone becomes an admin.
  const { error } = await db.from("profiles").update({ role: u.role, full_name: u.fullName }).eq("id", id);
  if (error) throw error;
  return id;
}

const opts = (...texts: string[]): QuestionOption[] =>
  texts.map((text, i) => ({ id: String.fromCharCode(97 + i), text }));

const SAMPLE_EXAM = {
  title: "General Aptitude — Demo",
  description: "A short three-section exam used to demo Unbreak.",
  duration_seconds: 30 * 60,
  sections: [
    {
      title: "Quantitative",
      questions: [
        { prompt: "What is 15% of 240?", options: opts("24", "32", "36", "40") },
        { prompt: "A train covers 180 km in 3 hours. Its speed is:", options: opts("50 km/h", "60 km/h", "65 km/h", "90 km/h") },
        { prompt: "Next in the series 2, 6, 12, 20, 30, …?", options: opts("40", "42", "44", "36") },
        { prompt: "If 3x + 7 = 22, then x =", options: opts("3", "4", "5", "6") },
      ],
    },
    {
      title: "Verbal",
      questions: [
        { prompt: "Choose the synonym of “resilient”.", options: opts("Fragile", "Rigid", "Adaptable", "Hesitant") },
        { prompt: "Choose the antonym of “scarce”.", options: opts("Rare", "Abundant", "Limited", "Sparse") },
        { prompt: "Pick the correctly spelled word.", options: opts("Accomodate", "Acommodate", "Accommodate", "Acomodate") },
        { prompt: "“Break the ice” means to:", options: opts("Start a conversation", "Cause trouble", "Cool down", "End a friendship") },
      ],
    },
    {
      title: "Logical Reasoning",
      questions: [
        { prompt: "All cats are animals. Some animals are pets. Therefore:", options: opts("All cats are pets", "Some cats are pets", "No conclusion follows", "No cats are pets") },
        { prompt: "Odd one out:", options: opts("Square", "Triangle", "Circle", "Cube") },
        { prompt: "If MONDAY is coded NPOEBZ, then FRIDAY is:", options: opts("GSJEBZ", "GSJECZ", "HSJEBZ", "GRJEBZ") },
        { prompt: "A is B’s brother, C is A’s mother. C is B’s:", options: opts("Aunt", "Mother", "Sister", "Grandmother") },
      ],
    },
  ],
};

async function seedExam(adminId: string): Promise<string> {
  const { data: existing } = await db.from("exams").select("id").eq("title", SAMPLE_EXAM.title).maybeSingle();
  if (existing) {
    console.log(`Exam already present: ${SAMPLE_EXAM.title}`);
    return existing.id;
  }

  const { data: exam, error } = await db
    .from("exams")
    .insert({
      title: SAMPLE_EXAM.title,
      description: SAMPLE_EXAM.description,
      duration_seconds: SAMPLE_EXAM.duration_seconds,
      published: true,
      created_by: adminId,
    })
    .select("id")
    .single();
  if (error) throw error;

  for (const [sIdx, section] of SAMPLE_EXAM.sections.entries()) {
    const { data: s, error: sErr } = await db
      .from("sections")
      .insert({ exam_id: exam.id, title: section.title, position: sIdx + 1 })
      .select("id")
      .single();
    if (sErr) throw sErr;

    const { error: qErr } = await db.from("questions").insert(
      section.questions.map((q, qIdx) => ({
        section_id: s.id,
        position: qIdx + 1,
        prompt: q.prompt,
        options: q.options,
      })),
    );
    if (qErr) throw qErr;
  }
  console.log(`Created exam: ${SAMPLE_EXAM.title}`);
  return exam.id;
}

const ids: Record<string, string> = {};
for (const u of USERS) {
  ids[u.role] = await ensureUser(u);
  console.log(`User ready: ${u.email} / ${PASSWORD} (${u.role})`);
}
await seedImages(db, await seedExam(ids.admin));

// Demo images for the sample exam (step 9): simple diagrams drawn as SVG,
// rendered and encrypted exactly like an admin upload. Fine details (small
// labels, thin lines) make the low-res preview vs high-res difference visible.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@unbreak/shared";
import { prepareImage } from "../apps/web/src/lib/media/prepare";

const W = 1600;
const font = `font-family="DejaVu Sans, Noto Sans, sans-serif"`;
const svg = (h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}"><rect width="100%" height="100%" fill="#ffffff"/>${body}</svg>`;

function train() {
  const ticks = Array.from({ length: 10 }, (_, i) => {
    const x = 200 + i * 133.3;
    return `<line x1="${x}" y1="430" x2="${x}" y2="450" stroke="#64748b" stroke-width="2"/><text x="${x}" y="480" ${font} font-size="18" fill="#64748b" text-anchor="middle">${i * 20} km</text>`;
  }).join("");
  return svg(
    700,
    `<line x1="200" y1="420" x2="1400" y2="420" stroke="#0f172a" stroke-width="6"/>
     <line x1="200" y1="440" x2="1400" y2="440" stroke="#0f172a" stroke-width="6"/>${ticks}
     <circle cx="200" cy="430" r="26" fill="#2563eb"/><text x="200" y="370" ${font} font-size="40" text-anchor="middle">Station A</text>
     <circle cx="1400" cy="430" r="26" fill="#16a34a"/><text x="1400" y="370" ${font} font-size="40" text-anchor="middle">Station B</text>
     <rect x="560" y="330" width="360" height="80" rx="16" fill="#f97316"/><rect x="590" y="345" width="60" height="35" fill="#fff"/><rect x="670" y="345" width="60" height="35" fill="#fff"/><rect x="750" y="345" width="60" height="35" fill="#fff"/>
     <text x="800" y="200" ${font} font-size="64" font-weight="bold" text-anchor="middle">180 km in 3 hours</text>
     <text x="800" y="600" ${font} font-size="22" fill="#64748b" text-anchor="middle">Not to scale · constant speed assumed · departure 09:00, arrival 12:00</text>`,
  );
}

function series() {
  const values = ["2", "6", "12", "20", "30", "?"];
  const boxes = values
    .map((v, i) => {
      const x = 130 + i * 240;
      return `<rect x="${x}" y="260" width="180" height="180" rx="20" fill="${v === "?" ? "#fef3c7" : "#e0e7ff"}" stroke="#334155" stroke-width="4"/><text x="${x + 90}" y="380" ${font} font-size="80" font-weight="bold" text-anchor="middle">${v}</text>`;
    })
    .join("");
  const steps = ["+4", "+6", "+8", "+10", "?"]
    .map((d, i) => {
      const x = 130 + i * 240 + 90;
      return `<path d="M ${x} 250 Q ${x + 120} 140 ${x + 240} 250" fill="none" stroke="#94a3b8" stroke-width="3"/><text x="${x + 120}" y="170" ${font} font-size="30" fill="#475569" text-anchor="middle">${d}</text>`;
    })
    .join("");
  return svg(
    600,
    `${steps}${boxes}<text x="800" y="540" ${font} font-size="22" fill="#64748b" text-anchor="middle">The differences between neighbours grow by 2 each step</text>`,
  );
}

function shapes() {
  return svg(
    560,
    `<rect x="120" y="160" width="240" height="240" fill="#bfdbfe" stroke="#1e3a8a" stroke-width="6"/>
     <polygon points="620,150 760,400 480,400" fill="#bbf7d0" stroke="#14532d" stroke-width="6"/>
     <circle cx="1000" cy="280" r="125" fill="#fde68a" stroke="#78350f" stroke-width="6"/>
     <polygon points="1300,200 1420,140 1500,200 1380,260" fill="#fecaca" stroke="#7f1d1d" stroke-width="6"/>
     <polygon points="1300,200 1380,260 1380,410 1300,350" fill="#fca5a5" stroke="#7f1d1d" stroke-width="6"/>
     <polygon points="1380,260 1500,200 1500,350 1380,410" fill="#f87171" stroke="#7f1d1d" stroke-width="6"/>
     <text x="240" y="480" ${font} font-size="36" text-anchor="middle">Square</text>
     <text x="620" y="480" ${font} font-size="36" text-anchor="middle">Triangle</text>
     <text x="1000" y="480" ${font} font-size="36" text-anchor="middle">Circle</text>
     <text x="1400" y="480" ${font} font-size="36" text-anchor="middle">Cube</text>`,
  );
}

function family() {
  const person = (x: number, y: number, name: string, note: string, fill: string) =>
    `<rect x="${x - 140}" y="${y - 60}" width="280" height="120" rx="18" fill="${fill}" stroke="#334155" stroke-width="4"/><text x="${x}" y="${y + 5}" ${font} font-size="56" font-weight="bold" text-anchor="middle">${name}</text><text x="${x}" y="${y + 42}" ${font} font-size="20" fill="#475569" text-anchor="middle">${note}</text>`;
  return svg(
    700,
    `<line x1="800" y1="210" x2="800" y2="330" stroke="#334155" stroke-width="4"/>
     <line x1="450" y1="330" x2="1150" y2="330" stroke="#334155" stroke-width="4"/>
     <line x1="450" y1="330" x2="450" y2="440" stroke="#334155" stroke-width="4"/>
     <line x1="1150" y1="330" x2="1150" y2="440" stroke="#334155" stroke-width="4"/>
     ${person(800, 150, "C", "mother of A", "#fce7f3")}
     ${person(450, 500, "A", "male · brother of B", "#dbeafe")}
     ${person(1150, 500, "B", "?", "#fef9c3")}
     <text x="800" y="660" ${font} font-size="22" fill="#64748b" text-anchor="middle">Lines show parent → children</text>`,
  );
}

export const IMAGES: { prompt: string; alt: string; draw: () => string }[] = [
  { prompt: "A train covers 180 km in 3 hours. Its speed is:", alt: "A train between Station A and Station B, 180 km apart, taking 3 hours.", draw: train },
  { prompt: "Next in the series 2, 6, 12, 20, 30, …?", alt: "Boxes 2, 6, 12, 20, 30 and a question mark, with differences +4, +6, +8, +10 marked.", draw: series },
  { prompt: "Odd one out:", alt: "A square, a triangle, a circle and a cube.", draw: shapes },
  { prompt: "A is B’s brother, C is A’s mother. C is B’s:", alt: "Family tree: C at the top, with children A (B's brother) and B.", draw: family },
];

/** Attach the demo images to the sample exam's questions that don't have one yet. */
export async function seedImages(db: SupabaseClient<Database>, examId: string) {
  for (const img of IMAGES) {
    const { data: question } = await db
      .from("questions")
      .select("id, media(id), sections!inner(exam_id)")
      .eq("sections.exam_id", examId)
      .eq("prompt", img.prompt)
      .maybeSingle();
    if (!question || question.media) continue;

    const prepared = await prepareImage(Buffer.from(img.draw())); // sharp reads SVG directly
    for (const variant of ["low", "high"] as const) {
      const { error } = await db.storage
        .from("exam-media")
        .upload(`${prepared.id}/${variant}.bin`, prepared.sealed[variant], { contentType: "application/octet-stream" });
      if (error) throw error;
    }
    const { error } = await db.from("media").insert({
      id: prepared.id,
      question_id: question.id,
      width: prepared.width,
      height: prepared.height,
      low_bytes: prepared.sealed.low.byteLength,
      high_bytes: prepared.sealed.high.byteLength,
      alt: img.alt,
      key: prepared.key,
    });
    if (error) throw error;
    console.log(`Image added: ${img.prompt} (low ${prepared.sealed.low.byteLength} B, high ${prepared.sealed.high.byteLength} B)`);
  }
}

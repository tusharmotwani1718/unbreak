"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Pencil, Plus, Radio, Trash2, X } from "lucide-react";
import type { ExamQuestion } from "@unbreak/shared";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useActionRunner } from "@/hooks/use-action-runner";
import type { ExamTree } from "@/lib/data/exams";
import { plural } from "@/lib/format";
import {
  addSection,
  deleteExam,
  deleteQuestion,
  deleteSection,
  moveQuestion,
  moveSection,
  renameSection,
  saveQuestion,
  setExamPublished,
  updateExam,
  type ActionResult,
} from "../../actions";
import { QuestionImageField } from "./question-image-field";
import { StartsAtField } from "./starts-at-field";

type Section = ExamTree["sections"][number];

export function ExamEditor({ exam }: { exam: ExamTree }) {
  const questionCount = exam.sections.reduce((n, s) => n + s.questions.length, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{exam.title}</h1>
          <Badge variant={exam.published ? "default" : "outline"}>{exam.published ? "Published" : "Draft"}</Badge>
          {exam.published && (
            <Link href={`/admin/exams/${exam.id}/live`} className={buttonVariants({ variant: "outline", size: "sm", className: "ml-auto" })}>
              <Radio /> Live dashboard
            </Link>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {plural(exam.sections.length, "section")} · {plural(questionCount, "question")}
        </p>
      </div>

      <PublishCard exam={exam} />
      <DetailsCard exam={exam} />

      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold tracking-tight">Sections</h2>
        {exam.sections.length === 0 && (
          <p className="text-sm text-muted-foreground">No sections yet. Students move through sections in order.</p>
        )}
        {exam.sections.map((section, i) => (
          <SectionCard key={section.id} section={section} isFirst={i === 0} isLast={i === exam.sections.length - 1} />
        ))}
        <AddSectionForm examId={exam.id} />
      </div>

      <DangerZone examId={exam.id} />
    </div>
  );
}

// ---------------------------------------------------------------------------

function PublishCard({ exam }: { exam: ExamTree }) {
  const [pending, run] = useActionRunner();

  return (
    <Card>
      <CardContent className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="published">Published</Label>
          <p className="text-sm text-muted-foreground">
            {exam.published
              ? "Students can see and start this exam."
              : "Only you can see this exam. Every section needs at least one question to publish."}
          </p>
        </div>
        <Switch
          id="published"
          checked={exam.published}
          disabled={pending}
          onCheckedChange={(checked) =>
            run(() => setExamPublished(exam.id, checked), checked ? "Exam published" : "Exam unpublished")
          }
        />
      </CardContent>
      {exam.published && (
        <CardContent>
          <Alert>
            <AlertDescription>
              Edits apply to students immediately, including attempts in progress. Option letters follow their
              order, so reordering options changes what a saved answer points to.
            </AlertDescription>
          </Alert>
        </CardContent>
      )}
    </Card>
  );
}

function DetailsCard({ exam }: { exam: ExamTree }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(
    updateExam.bind(null, exam.id),
    null,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent>
        <form action={action} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="title">Title</Label>
            <Input id="title" name="title" defaultValue={exam.title} required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="description">Description</Label>
            <Textarea id="description" name="description" defaultValue={exam.description} rows={3} />
          </div>
          <div className="flex flex-col gap-2 sm:w-48">
            <Label htmlFor="durationMinutes">Duration (minutes)</Label>
            <Input
              id="durationMinutes"
              name="durationMinutes"
              type="number"
              min={1}
              max={600}
              defaultValue={Math.round(exam.durationSeconds / 60)}
              required
            />
          </div>
          <StartsAtField defaultValue={exam.startsAt} />
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save details"}
            </Button>
            {state?.ok && !pending && <span className="text-sm text-muted-foreground">Saved</span>}
            {state && !state.ok && (
              <span role="alert" className="text-sm text-destructive">
                {state.error}
              </span>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function SectionCard({ section, isFirst, isLast }: { section: Section; isFirst: boolean; isLast: boolean }) {
  const [pending, run] = useActionRunner();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(section.title);
  const [adding, setAdding] = useState(false);

  async function submitRename(e: React.FormEvent) {
    e.preventDefault();
    if (await run(() => renameSection(section.id, title))) setRenaming(false);
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        {renaming ? (
          <form onSubmit={submitRename} className="flex flex-1 gap-2">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Section title" autoFocus />
            <Button type="submit" size="sm" disabled={pending}>
              Save
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setTitle(section.title);
                setRenaming(false);
              }}
            >
              Cancel
            </Button>
          </form>
        ) : (
          <div className="flex flex-col gap-1">
            <CardTitle>
              Section {section.position}: {section.title}
            </CardTitle>
            <CardDescription>{plural(section.questions.length, "question")}</CardDescription>
          </div>
        )}
        {!renaming && (
          <div className="flex shrink-0 gap-1">
            <Button size="icon-sm" variant="ghost" aria-label="Rename section" onClick={() => setRenaming(true)}>
              <Pencil />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Move section up"
              disabled={pending || isFirst}
              onClick={() => run(() => moveSection(section.id, -1))}
            >
              <ArrowUp />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Move section down"
              disabled={pending || isLast}
              onClick={() => run(() => moveSection(section.id, 1))}
            >
              <ArrowDown />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Delete section"
              disabled={pending}
              onClick={() => {
                if (confirm(`Delete “${section.title}” and its ${plural(section.questions.length, "question")}?`)) {
                  run(() => deleteSection(section.id), "Section deleted");
                }
              }}
            >
              <Trash2 />
            </Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {section.questions.map((q, i) => (
          <QuestionRow key={q.id} question={q} isFirst={i === 0} isLast={i === section.questions.length - 1} />
        ))}
        {adding ? (
          <QuestionEditor
            onCancel={() => setAdding(false)}
            onSave={async (input) => {
              const saved = await run(() => saveQuestion({ sectionId: section.id }, input), "Question added");
              if (saved) setAdding(false);
              return saved;
            }}
            pending={pending}
          />
        ) : (
          <Button variant="outline" size="sm" className="self-start" onClick={() => setAdding(true)}>
            <Plus /> Add question
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function AddSectionForm({ examId }: { examId: string }) {
  const [pending, run] = useActionRunner();
  const [title, setTitle] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (await run(() => addSection(examId, title), "Section added")) setTitle("");
  }

  return (
    <form onSubmit={submit} className="flex gap-2">
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="New section title, e.g. Quantitative"
        aria-label="New section title"
      />
      <Button type="submit" variant="secondary" disabled={pending || !title.trim()}>
        <Plus /> Add section
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------

function QuestionRow({ question, isFirst, isLast }: { question: ExamQuestion; isFirst: boolean; isLast: boolean }) {
  const [pending, run] = useActionRunner();
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <QuestionEditor
        initial={question}
        pending={pending}
        onCancel={() => setEditing(false)}
        onSave={async (input) => {
          const saved = await run(() => saveQuestion({ questionId: question.id }, input), "Question saved");
          if (saved) setEditing(false);
          return saved;
        }}
      />
    );
  }

  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
      <div className="flex min-w-0 flex-col gap-2">
        <p className="font-medium">
          <span className="text-muted-foreground">Q{question.position}.</span> {question.prompt}
        </p>
        <ol className="grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
          {question.options.map((o) => (
            <li key={o.id}>
              <span className="font-mono">{o.id.toUpperCase()}.</span> {o.text}
            </li>
          ))}
        </ol>
        <QuestionImageField questionId={question.id} image={question.image} />
      </div>
      <div className="flex shrink-0 gap-1">
        <Button size="icon-sm" variant="ghost" aria-label="Edit question" onClick={() => setEditing(true)}>
          <Pencil />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Move question up"
          disabled={pending || isFirst}
          onClick={() => run(() => moveQuestion(question.id, -1))}
        >
          <ArrowUp />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Move question down"
          disabled={pending || isLast}
          onClick={() => run(() => moveQuestion(question.id, 1))}
        >
          <ArrowDown />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Delete question"
          disabled={pending}
          onClick={() => {
            if (confirm("Delete this question?")) run(() => deleteQuestion(question.id), "Question deleted");
          }}
        >
          <Trash2 />
        </Button>
      </div>
    </div>
  );
}

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;

function QuestionEditor({
  initial,
  pending,
  onSave,
  onCancel,
}: {
  initial?: ExamQuestion;
  pending: boolean;
  onSave: (input: { prompt: string; options: string[] }) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [prompt, setPrompt] = useState(initial?.prompt ?? "");
  const [options, setOptions] = useState<string[]>(initial?.options.map((o) => o.text) ?? ["", "", "", ""]);

  const setOption = (i: number, text: string) => setOptions((prev) => prev.map((o, j) => (j === i ? text : o)));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ prompt, options });
      }}
      className="flex flex-col gap-3 rounded-lg border border-dashed p-3"
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={`prompt-${initial?.id ?? "new"}`}>Question</Label>
        <Textarea
          id={`prompt-${initial?.id ?? "new"}`}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={2}
          autoFocus
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Options (single choice)</legend>
        {options.map((text, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-5 font-mono text-sm text-muted-foreground">{String.fromCharCode(65 + i)}.</span>
            <Input value={text} onChange={(e) => setOption(i, e.target.value)} aria-label={`Option ${i + 1}`} />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove option ${i + 1}`}
              disabled={options.length <= MIN_OPTIONS}
              onClick={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
            >
              <X />
            </Button>
          </div>
        ))}
        {options.length < MAX_OPTIONS && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="self-start"
            onClick={() => setOptions((prev) => [...prev, ""])}
          >
            <Plus /> Add option
          </Button>
        )}
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save question"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------

function DangerZone({ examId }: { examId: string }) {
  const [pending, run] = useActionRunner();

  return (
    <Card className="border-destructive/30">
      <CardContent className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className="font-medium">Delete exam</span>
          <span className="text-sm text-muted-foreground">
            Removes the exam, its questions and every attempt. This can&apos;t be undone.
          </span>
        </div>
        <Button
          variant="destructive"
          disabled={pending}
          onClick={() => {
            if (confirm("Delete this exam and all its attempts?")) run(() => deleteExam(examId));
          }}
        >
          Delete
        </Button>
      </CardContent>
    </Card>
  );
}

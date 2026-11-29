"use client";

import { startTransition, useActionState, useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Check, Flag, Timer, Trash2, X } from "lucide-react";
import { deleteTestReview, finishPractice, saveResponse, startPractice } from "@/app/(student)/practice/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { Content } from "@/lib/content";
import type { TestResponse } from "@/database/schema";
import { choiceIds, type ChoiceSelection } from "@/lib/choice-selection";
import { isWritten } from "@/lib/written-answer";
import { Textarea } from "@/components/ui/textarea";
import { isRanked } from "@/lib/ranked-answer";
import { RankedFields, rankedLabels } from "@/components/ranked-fields";
import { OptionContent } from "@/components/option-content";
import { useActionToast } from "@/components/action-notifications";

export function PracticeSetup({ papers, defaults }: { papers: { name: string }[]; defaults: { minutes: number; marks: number; penalty: "third" | "none" } }) {
  const [state, action, pending] = useActionState(startPractice, {});
  useActionToast(state, undefined, "The test could not start");
  return <form action={action} className="grid max-w-lg gap-4">
    <label className="field">Paper<NativeSelect name="source" aria-label="Paper" defaultValue={papers.length === 1 ? papers[0].name : ""}>
      <NativeSelectOption value="">All published questions</NativeSelectOption>{papers.map(({ name }) => <NativeSelectOption key={name}>{name}</NativeSelectOption>)}
    </NativeSelect></label>
    <div className="field-grid">
      <label className="field">Duration (minutes)<Input name="minutes" type="number" defaultValue={defaults.minutes} min={1} max={180} required /></label>
      <label className="field">Marks per correct answer<Input name="marks" type="number" defaultValue={defaults.marks} min={1} max={10} required /></label>
    </div>
    <label className="field">Wrong answer penalty<NativeSelect name="penalty" aria-label="Wrong answer penalty" defaultValue={defaults.penalty}><NativeSelectOption value="third">One-third of the marks</NativeSelectOption><NativeSelectOption value="none">No penalty</NativeSelectOption></NativeSelect></label>
    {state.error && <p className="form-error" role="alert">{state.error}</p>}
    <Button className="justify-self-start" disabled={pending}>{pending ? "Starting…" : "Start test"}</Button>
  </form>;
}

export function TestTimer({ id, seconds, unanswered }: { id: string; seconds: number; unanswered: number }) {
  const [state, action, pending] = useActionState(finishPractice.bind(null, id), {});
  const [remaining, setRemaining] = useState(seconds);
  const [open, setOpen] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const submitted = useRef(false);
  useActionToast(state, undefined, "The test could not be submitted");
  function submit() {
    if (submitted.current) return;
    submitted.current = true;
    setOpen(false);
    form.current?.requestSubmit();
  }
  useEffect(() => {
    const finishAt = Date.now() + seconds * 1000;
    const timer = setInterval(() => setRemaining(Math.max(0, Math.ceil((finishAt - Date.now()) / 1000))), 250);
    return () => clearInterval(timer);
  }, [seconds]);
  useEffect(() => {
    if (!remaining) submit();
  }, [remaining]);
  useEffect(() => {
    if (state.error) submitted.current = false;
  }, [state]);
  const show = `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;
  return <div className="flex flex-wrap items-center gap-3">
    <span className="flex items-center gap-2 text-sm tabular-nums" aria-label="Time remaining"><Timer size={16} />{show}</span>
    <form action={action} ref={form} />
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild><Button type="button" disabled={pending}>{pending ? "Submitting…" : "Submit test"}</Button></AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>Submit this test?</AlertDialogTitle>
        <AlertDialogDescription>{unanswered ? `${unanswered} unanswered. You can review your answers after submitting.` : "You can review your answers after submitting."}</AlertDialogDescription>
        <div className="flex justify-end gap-2">
          <AlertDialogCancel asChild><Button type="button" variant="outline">Keep working</Button></AlertDialogCancel>
          <Button type="button" onClick={submit}>Submit test</Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
    {state.error && <p role="alert" className="form-error">{state.error}</p>}
  </div>;
}

export function TestOptions({ id, questionId, importId, options, interaction, prompts, response, answer, ended }: {
  id: string; questionId: string; importId?: string | null; options: Content["options"]; interaction: Content["interaction"];
  response: TestResponse; answer?: ChoiceSelection | null; ended: boolean; prompts?: string[];
}) {
  const [state, action, pending] = useActionState(saveResponse.bind(null, id, questionId), {});
  useActionToast(state, undefined, "The test response could not be saved");
  const multiple = interaction === "multiple_choice";
  const prompt = interaction === "true_false" ? "Select True or False" : multiple ? "Select all correct answers" : "Select one answer";
  const [selectedIds, select] = useOptimistic(choiceIds(response.options ?? response.option), (_current, next: string[]) => next);
  const answerIds = choiceIds(answer);
  const written = isWritten(interaction);
  const ranked = isRanked(interaction);
  return <form action={action} noValidate={ranked} className="test-options" onSubmit={(event) => {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (written || ranked || !(submitter instanceof HTMLButtonElement)) return;
    const clearing = submitter.name === "selection" && submitter.value === "clear";
    if (!clearing && submitter.name !== "option") return;
    event.preventDefault();
    if (!clearing && selectedIds.includes(submitter.value)) return;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => {
      select(clearing ? [] : [submitter.value]);
      action(data);
    });
  }}>
    <fieldset disabled={ended || (pending && (written || ranked))} className="answer-form">
      <legend>{ended ? "Answer review" : written ? "Enter your response" : prompt}</legend>
      {written ? <>
        <Textarea key={response.option} aria-label="Your response" name="option" defaultValue={response.option ?? ""}
          rows={3} maxLength={8000} />
        {ended && typeof answer === "string" && <p className="mt-2 whitespace-pre-wrap text-sm"><strong>Expected answer</strong> {interaction === "descriptive" ? answer : answer.replaceAll(" || ", " or ")}</p>}
        {!ended && <Button className="mt-2" type="submit" name="selection" value="written">Save response</Button>}
      </> : ranked ? <>
        <RankedFields key={response.options?.join(",")} options={options} prompts={prompts} selected={selectedIds} />
        {ended ? <p className="mt-3 whitespace-pre-wrap text-sm">{rankedLabels(options, answerIds, prompts)}</p>
          : <Button className="mt-2" type="submit">Save response</Button>}
      </> : options.map((option) => {
        const selected = selectedIds.includes(option.id);
        const correct = ended && answerIds.includes(option.id);
        const wrong = ended && selected && !correct;
        const style = correct ? "option-correct" : wrong ? "option-incorrect" : selected ? "option-selected" : "";
        const feedback = correct ? <Check aria-label="Correct option" /> : wrong ? <X aria-label="Your incorrect answer" /> : null;
        if (multiple) return <label key={option.id} className={`option option-checkbox test-choice ${style}`}>
          <input type="checkbox" name="option" value={option.id} checked={selected} data-test-answer
            onChange={(event) => {
              const next = event.target.checked ? [...selectedIds, option.id] : selectedIds.filter((value) => value !== option.id);
              const data = new FormData();
              data.set("selection", "multiple");
              next.forEach((value) => data.append("option", value));
              startTransition(() => { select(next); action(data); });
            }} />
          <span className="option-letter">{option.label}.</span><OptionContent option={option} importId={importId} testSessionId={id} />{feedback}
        </label>;
        return <Button key={option.id} type="submit" variant="outline" name="option" value={option.id} aria-pressed={selected} data-test-answer
          className={`option inline-option test-choice ${style}`}>
          <span className="option-letter">{option.label}.</span><OptionContent option={option} importId={importId} testSessionId={id} />
          {feedback ?? (selected ? <Check aria-hidden="true" /> : <span />)}
        </Button>;
      })}
    </fieldset>
    {!ended && <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" name="mark" value="toggle" variant="ghost" disabled={pending}><Flag />{response.marked ? "Unmark for review" : "Mark for review"}</Button>
      {selectedIds.length > 0 && <Button type="submit" name="selection" value="clear" variant="ghost" disabled={pending}>Clear selection</Button>}
      <span aria-live="polite" className="text-sm text-muted-foreground">{pending ? "Saving…" : selectedIds.length ? "Answer saved" : ""}</span>
    </div>}
    {state.error && <p role="alert" className="form-error">{state.error}</p>}
  </form>;
}

export function DeleteReview({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [pending, startDeletion] = useTransition();

  function confirmDelete() {
    startDeletion(async () => {
      try {
        if (await deleteTestReview(id)) {
          setOpen(false);
          toast.success("Test review deleted.");
        } else {
          setOpen(false);
          toast.error("This test review is unavailable.");
        }
      } catch {
        setOpen(false);
        toast.error("The test review could not be deleted. Try again.");
      }
    });
  }

  return <AlertDialog open={open} onOpenChange={(next) => { if (!pending) setOpen(next); }}>
    <AlertDialogTrigger asChild>
      <Button type="button" variant="ghost" size="sm"><Trash2 />Delete review</Button>
    </AlertDialogTrigger>
    <AlertDialogContent onEscapeKeyDown={(event) => { if (pending) event.preventDefault(); }}>
      <div className="grid gap-2">
        <AlertDialogTitle className="text-lg font-semibold">Delete this test review?</AlertDialogTitle>
        <AlertDialogDescription className="text-sm text-muted-foreground">Individual attempts will stay in Progress.</AlertDialogDescription>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <AlertDialogCancel asChild><Button type="button" variant="outline" disabled={pending}>Cancel</Button></AlertDialogCancel>
        <Button type="button" onClick={confirmDelete} disabled={pending}>{pending ? "Deleting…" : "Delete review"}</Button>
      </div>
    </AlertDialogContent>
  </AlertDialog>;
}

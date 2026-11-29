"use client";

import { useActionToast } from "@/components/action-notifications";

import { ArrowRight, Check, CircleCheck, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useState, useTransition } from "react";
import { DetailedExplanation } from "@/components/detailed-explanation";
import { OptionContent } from "@/components/option-content";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { answerDrill } from "@/app/(student)/practice/drill/actions";
import { submitAnswer, type AnswerState } from "@/app/(student)/actions";
import type { Content } from "@/lib/content";
import { choiceIds } from "@/lib/choice-selection";
import { isWritten, type WrittenInteraction } from "@/lib/written-answer";
import { Textarea } from "@/components/ui/textarea";
import { isRanked } from "@/lib/ranked-answer";
import { RankedFields, rankedLabels } from "@/components/ranked-fields";

type Props = { testSessionId?: string; drillId?: string; initialResult?: AnswerState; terms?: string[]; id: string; importId?: string | null; revision: number; options: Content["options"]; interaction: Content["interaction"]; prompts?: string[]; next?: string; inline?: boolean; mode?: "practice" | "bank" };

export function AnswerForm(props: Props) {
  const [round, setRound] = useState(0);
  if (isWritten(props.interaction)) return <WrittenRound key={round} {...props} interaction={props.interaction} retry={() => setRound(round + 1)} />;
  if (isRanked(props.interaction)) return <RankedRound key={round} {...props} retry={() => setRound(round + 1)} />;
  return <AnswerRound key={round} {...props} retry={() => setRound(round + 1)} />;
}

function RankedRound({ id, inline, revision, mode = "bank", options, prompts, retry, next, drillId, initialResult, importId, testSessionId }: Props & { retry: () => void }) {
  const [result, action, pending] = useActionState(drillId ? answerDrill.bind(null, drillId, id) : submitAnswer.bind(null, id, revision, mode), initialResult ?? {});
  useActionToast(result, undefined, "The response could not be checked");
  return <form action={action} className="answer-form grid gap-3">
    <fieldset disabled={pending || Boolean(result.answer)}>
      <legend>{prompts ? "Match each prompt" : "Place items in order"}</legend>
      <RankedFields key={result.answer ? "review" : "answer"} options={options} prompts={prompts} selected={choiceIds(result.selected)} />
    </fieldset>
    {result.error && <p className="form-error" role="alert">{result.error}</p>}
    {result.answer ? <>
      <Alert className={`answer-result ${result.correct ? "answer-correct" : "answer-incorrect"}`}>
        <AlertTitle>{result.correct === undefined ? "Reference answer" : result.correct ? "Correct answer" : "Incorrect answer"}</AlertTitle>
        <AlertDescription className="whitespace-pre-wrap">{rankedLabels(options, choiceIds(result.answer), prompts)}</AlertDescription>
      </Alert>
      <DetailedExplanation text={result.explanation} crops={result.explanationCrops} importId={importId} sessionId={testSessionId} open={!inline} />
      <div className="form-actions">{!drillId && <Button type="button" variant="outline" onClick={retry}>Try again</Button>}
        {next && <Button asChild><Link href={next} scroll={false}>Next question <ArrowRight /></Link></Button>}</div>
    </> : <Button type="submit" disabled={pending} className="justify-self-start">Check answer</Button>}
  </form>;
}

function WrittenRound({ id, inline, revision, interaction, mode = "bank", retry, next, drillId, initialResult, importId, testSessionId }: Props & { interaction: WrittenInteraction; retry: () => void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [response, setResponse] = useState(typeof initialResult?.selected === "string" ? initialResult.selected : "");
  const [result, setResult] = useState<AnswerState>(initialResult ?? {});
  const [pending, startSubmission] = useTransition();
  const descriptive = interaction === "descriptive";
  return <form className="answer-form grid gap-3" onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startSubmission(async () => setResult(await (drillId ? answerDrill(drillId, id, {}, data) : submitAnswer(id, revision, mode, {}, data))));
  }}>
    <label className="field">Your response
      <Textarea name="option" aria-label="Your response" value={response} onChange={(event) => setResponse(event.target.value)}
        rows={descriptive ? 5 : 2} maxLength={8000}
        disabled={!ready} readOnly={Boolean(result.answer)} required />
    </label>
    {result.error && <p className="form-error" role="alert">{result.error}</p>}
    {result.answer ? <>
      <Alert className={descriptive ? undefined : `answer-result ${result.correct ? "answer-correct" : "answer-incorrect"}`}>
        <AlertTitle>{descriptive || result.correct === undefined ? "Reference answer" : result.correct ? "Correct answer" : "Incorrect answer"}</AlertTitle>
        <AlertDescription className="whitespace-pre-wrap">{typeof result.answer === "string" && !descriptive ? result.answer.replaceAll(" || ", " or ") : result.answer}</AlertDescription>
      </Alert>
      {descriptive && <p className="text-sm text-muted-foreground">Compare your response with the reference answer.</p>}
      <DetailedExplanation text={result.explanation} crops={result.explanationCrops} importId={importId} sessionId={testSessionId} open={!inline} />
      <div className="form-actions">{!drillId && <Button type="button" variant="outline" onClick={retry}>Try again</Button>}
        {next && <Button asChild><Link href={next} scroll={false}>Next question <ArrowRight /></Link></Button>}</div>
    </> : <Button type="submit" disabled={!ready || pending || !response.trim()} className="justify-self-start">{descriptive ? "Reveal reference answer" : "Check answer"}</Button>}
  </form>;
}

function AnswerRound({ id, importId, testSessionId, revision, options, interaction, next, terms, inline = false, mode = "bank", retry, drillId, initialResult }: Props & { retry: () => void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [selected, select] = useState<string[]>(() => choiceIds(initialResult?.selected));
  const [result, action, pending] = useActionState(drillId ? answerDrill.bind(null, drillId, id) : submitAnswer.bind(null, id, revision, mode), initialResult ?? {});
  useActionToast(result, undefined, "The response could not be checked");
  const answerIds = choiceIds(result.answer);
  const answers = options.filter((option) => answerIds.includes(option.id));
  const graded = answers.length > 0;
  const multiple = interaction === "multiple_choice";
  const prompt = interaction === "true_false" ? "Select True or False" : multiple ? "Select all correct answers" : "Select one answer";
  const immediate = inline && !multiple;
  return <form action={action} className="answer-form">
    <fieldset disabled={!ready || pending || graded}>
      <legend className={immediate ? "sr-only" : undefined}>{prompt}</legend>
      {options.map((option) => {
        const correct = answerIds.includes(option.id);
        const incorrect = graded && choiceIds(result.selected).includes(option.id) && !correct;
        const state = correct ? "option-correct" : incorrect ? "option-incorrect" : "";
        const checked = selected.includes(option.id);
        const content = <>
          <span className="option-letter">{option.label}.</span><OptionContent option={option} importId={importId} testSessionId={testSessionId} terms={terms} />
          {correct ? <Check size={17} aria-label="Correct" /> : incorrect ? <X size={17} aria-label="Your answer was incorrect" /> : !inline && !multiple && <span className="option-radio" />}
        </>;
        return immediate
          ? <Button key={option.id} className={`option inline-option ${state}`} variant="ghost" type="submit" name="option" value={option.id}>{content}</Button>
          : <label key={option.id} className={`option ${multiple ? "option-checkbox" : ""} ${checked ? "option-selected" : ""} ${state}`}>
              <input type={multiple ? "checkbox" : "radio"} name="option" value={option.id} checked={checked}
                onChange={() => select(multiple ? (checked ? selected.filter((value) => value !== option.id) : [...selected, option.id]) : [option.id])} />{content}
            </label>;
      })}
    </fieldset>
    <div aria-live="polite">
      {result.error && <p className="form-error">{result.error}</p>}
      {graded && <Alert className={`answer-result mt-3 ${result.correct ? "answer-correct" : "answer-incorrect"}`}>
        {result.correct ? <Check /> : <X />}
        <AlertTitle>{result.correct === undefined ? "Reference answer" : result.correct ? "Correct answer" : "Incorrect answer"}</AlertTitle>
        <AlertDescription>{answers.length === 1 ? "Correct option: " : "Correct options: "}{answers.map((answer) => `${answer.label}. ${answer.text}`).join("; ")}</AlertDescription>
      </Alert>}
      {graded && <DetailedExplanation text={result.explanation} crops={result.explanationCrops} importId={importId} sessionId={testSessionId} open={!inline} />}
    </div>
    {immediate && !graded && <p className="mt-2 text-xs text-muted-foreground">Choose an option to check your answer.</p>}
    {(!immediate || graded) && <div className="form-actions">
      {graded
        ? <>{!drillId && <Button type="button" variant="outline" size="sm" onClick={retry}><RotateCcw /> Try again</Button>}{next && <Button asChild><Link href={next} scroll={false}>Next question <ArrowRight /></Link></Button>}</>
        : <Button type="submit" disabled={!selected.length || pending}><CircleCheck />{pending ? "Checking…" : "Check answer"}</Button>}
    </div>}
  </form>;
}

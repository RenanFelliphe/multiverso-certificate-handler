"use client";

// Builder of the "who receives" rule (docs/cursos-alunos-dashboards/design.md
// §12.2–§12.3): groups of conditions joined by E, groups joined by OU.
// Each condition = column (or average/sum, or "at least N/N% of columns")
// + operator + value (fixed, another column, or a date of the edition).
// No inversion: negatives are explicit operators.
//
// The draft may hold incomplete conditions while they are typed;
// `completeRule` keeps only what can be sent to the API.

import { useState } from "react";
import { Button, fieldClass } from "@/components/ui";
import {
  DATE_OPS,
  FILLED_OPS,
  NUMBER_OPS,
  OPTION_OPS,
  type CellTest,
  type ColumnInfo,
  type Condition,
  type SelectionRule,
  type ValueRef,
} from "@/lib/imports";

const small = `${fieldClass} !py-1.5 text-[13px]`;

// ---------------------------------------------------------------------
// Completeness
// ---------------------------------------------------------------------

function refComplete(ref: ValueRef | undefined, type: "number" | "date"): boolean {
  if (!ref) return false;
  if (ref.kind === "column") return ref.column !== "";
  if (ref.kind === "edition") return type === "date";
  if (type === "number") return ref.value !== "" && Number.isFinite(Number(String(ref.value).replace(",", ".")));
  return typeof ref.value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ref.value);
}

function testComplete(test: CellTest): boolean {
  switch (test.type) {
    case "number":
    case "date":
      return refComplete(test.value, test.type) && (test.op !== "between" || refComplete(test.value2, test.type));
    case "option":
      return test.values.some((v) => v.trim() !== "");
    case "filled":
      return true;
  }
}

export function conditionComplete(c: Condition): boolean {
  if (c.kind === "column") return c.column !== "" && testComplete(c.test);
  if (c.columns.length === 0) return false;
  if (c.kind === "atLeast" && (!(c.amount > 0) || (c.unit === "percent" && c.amount > 100) || (c.unit === "count" && c.amount > c.columns.length))) {
    return false;
  }
  return testComplete(c.test);
}

/** The rule without incomplete conditions (null when nothing is left). */
export function completeRule(rule: SelectionRule | null): SelectionRule | null {
  if (!rule) return null;
  const groups = rule.groups
    .map((g) => ({
      conditions: g.conditions.filter(conditionComplete).map((c) =>
        c.test.type === "option" ? { ...c, test: { ...c.test, values: c.test.values.filter((v) => v.trim() !== "") } } : c
      ) as Condition[],
    }))
    .filter((g) => g.conditions.length > 0);
  return groups.length > 0 ? { groups } : null;
}

// ---------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------

function defaultTest(column: ColumnInfo | undefined): CellTest {
  switch (column?.type) {
    case "number":
      return { type: "number", op: "gte", value: { kind: "value", value: "" } };
    case "date":
      return { type: "date", op: "before", value: { kind: "edition", which: "end" } };
    case "option":
      return { type: "option", op: "in", values: [] };
    default:
      return { type: "filled", op: "filled" };
  }
}

function testOfType(type: CellTest["type"]): CellTest {
  switch (type) {
    case "number":
      return { type, op: "gte", value: { kind: "value", value: "" } };
    case "date":
      return { type, op: "before", value: { kind: "value", value: "" } };
    case "option":
      return { type, op: "in", values: [] };
    case "filled":
      return { type, op: "filled" };
  }
}

const EMPTY_CONDITION: Condition = { kind: "column", column: "", test: { type: "filled", op: "filled" } };

// ---------------------------------------------------------------------

export function RuleBuilder({
  rule,
  columns,
  missingColumns,
  onChange,
}: {
  rule: SelectionRule | null;
  columns: ColumnInfo[];
  missingColumns: string[];
  onChange: (rule: SelectionRule | null) => void;
}) {
  const groups = rule?.groups ?? [];
  const setGroups = (next: SelectionRule["groups"]) => onChange(next.length > 0 ? { groups: next } : null);
  const setCondition = (g: number, i: number, c: Condition) =>
    setGroups(groups.map((group, gi) => (gi === g ? { conditions: group.conditions.map((x, ci) => (ci === i ? c : x)) } : group)));
  const removeCondition = (g: number, i: number) =>
    setGroups(
      groups
        .map((group, gi) => (gi === g ? { conditions: group.conditions.filter((_, ci) => ci !== i) } : group))
        .filter((group) => group.conditions.length > 0)
    );
  const addCondition = (g: number) =>
    setGroups(groups.map((group, gi) => (gi === g ? { conditions: [...group.conditions, EMPTY_CONDITION] } : group)));

  return (
    <div className="space-y-3">
      {groups.length === 0 && (
        <p className="rounded-xl border border-dashed border-ink-200 bg-ink-50/60 px-4 py-3 text-sm text-ink-500">
          Sem regra: todas as linhas recebem. Adicione uma condição se a planilha traz quem não foi aprovado.
        </p>
      )}
      {groups.map((group, g) => (
        <div key={g}>
          {g > 0 && (
            <p className="my-2 flex items-center gap-3 text-xs font-bold tracking-wider text-brand-700 uppercase">
              <span className="h-px flex-1 bg-brand-200" /> ou <span className="h-px flex-1 bg-brand-200" />
            </p>
          )}
          <div className="rounded-xl border border-ink-200 bg-ink-50/40 p-3">
            <p className="mb-2 text-xs font-semibold text-ink-500">Grupo {g + 1} — todas as condições (E)</p>
            <div className="space-y-2">
              {group.conditions.map((condition, i) => (
                <div key={i}>
                  {i > 0 && <p className="my-1 pl-2 text-[11px] font-bold text-ink-400 uppercase">e</p>}
                  <ConditionEditor
                    condition={condition}
                    columns={columns}
                    missingColumns={missingColumns}
                    onChange={(c) => setCondition(g, i, c)}
                    onRemove={() => removeCondition(g, i)}
                  />
                </div>
              ))}
            </div>
            <div className="mt-2">
              <Button variant="ghost" onClick={() => addCondition(g)}>
                + condição (E)
              </Button>
            </div>
          </div>
        </div>
      ))}
      <Button variant="secondary" onClick={() => setGroups([...groups, { conditions: [EMPTY_CONDITION] }])}>
        {groups.length === 0 ? "+ Adicionar condição" : "+ Grupo (OU)"}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------

function ColumnSelect({
  value,
  columns,
  missing,
  onChange,
  filter,
  placeholder = "coluna…",
}: {
  value: string;
  columns: ColumnInfo[];
  missing: string[];
  onChange: (column: string) => void;
  filter?: (c: ColumnInfo) => boolean;
  placeholder?: string;
}) {
  const options = columns.filter((c) => !filter || filter(c));
  const isMissing = value !== "" && !columns.some((c) => c.name === value);
  return (
    <select
      className={`${small} max-w-56 ${isMissing || missing.includes(value) ? "!border-red-400 !bg-red-50" : ""}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{placeholder}</option>
      {isMissing && <option value={value}>{value} (não está na planilha)</option>}
      {options.map((c) => (
        <option key={c.index} value={c.name}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

function MultiColumnPicker({
  value,
  columns,
  onChange,
  filter,
}: {
  value: string[];
  columns: ColumnInfo[];
  onChange: (columns: string[]) => void;
  filter?: (c: ColumnInfo) => boolean;
}) {
  const [from, setFrom] = useState("");
  const options = columns.filter((c) => !filter || filter(c));
  const missing = value.filter((v) => !columns.some((c) => c.name === v));
  const label =
    value.length === 0
      ? "escolher colunas…"
      : value.length <= 3
        ? value.join(", ")
        : `${value[0]} … ${value[value.length - 1]} (${value.length})`;
  const toggle = (name: string) =>
    onChange(
      value.includes(name)
        ? value.filter((v) => v !== name)
        : options.filter((c) => c.name === name || value.includes(c.name)).map((c) => c.name)
    );
  const range = (from: string, to: string) => {
    const a = options.findIndex((c) => c.name === from);
    const b = options.findIndex((c) => c.name === to);
    if (a < 0 || b < 0) return;
    onChange(options.slice(Math.min(a, b), Math.max(a, b) + 1).map((c) => c.name));
  };
  return (
    <details className="relative">
      <summary className={`${small} cursor-pointer list-none ${missing.length > 0 ? "!border-red-400 !bg-red-50" : ""}`}>
        {label} ▾
      </summary>
      <div className="absolute z-20 mt-1 w-72 rounded-xl border border-ink-200 bg-white p-3 shadow-lg">
        <p className="mb-2 text-xs text-ink-500">Intervalo rápido:</p>
        <div className="mb-3 flex items-center gap-1">
          <select className={`${small} w-full`} value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">de…</option>
            {options.map((c) => (
              <option key={c.index}>{c.name}</option>
            ))}
          </select>
          <select
            className={`${small} w-full`}
            defaultValue=""
            onChange={(e) => range(from, e.target.value)}
          >
            <option value="">até…</option>
            {options.map((c) => (
              <option key={c.index}>{c.name}</option>
            ))}
          </select>
        </div>
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {missing.map((m) => (
            <label key={m} className="flex items-center gap-2 text-sm text-red-700">
              <input type="checkbox" checked onChange={() => onChange(value.filter((v) => v !== m))} /> {m} (não está na planilha)
            </label>
          ))}
          {options.map((c) => (
            <label key={c.index} className="flex items-center gap-2 text-sm text-ink-700">
              <input type="checkbox" checked={value.includes(c.name)} onChange={() => toggle(c.name)} /> {c.name}
            </label>
          ))}
        </div>
      </div>
    </details>
  );
}

function ConditionEditor({
  condition,
  columns,
  missingColumns,
  onChange,
  onRemove,
}: {
  condition: Condition;
  columns: ColumnInfo[];
  missingColumns: string[];
  onChange: (c: Condition) => void;
  onRemove: () => void;
}) {
  const complete = conditionComplete(condition);
  const firstColumn = condition.kind === "column" ? condition.column : condition.columns[0];
  const columnInfo = columns.find((c) => c.name === firstColumn);
  const numeric = (c: ColumnInfo) => c.type === "number" || c.type === "empty";

  const setKind = (kind: Condition["kind"]) => {
    if (kind === condition.kind) return;
    const cols = condition.kind === "column" ? (condition.column ? [condition.column] : []) : condition.columns;
    const numberTest: Extract<CellTest, { type: "number" }> =
      condition.test.type === "number" ? condition.test : { type: "number", op: "gte", value: { kind: "value", value: "" } };
    if (kind === "column") onChange({ kind, column: cols[0] ?? "", test: condition.test });
    else if (kind === "atLeast") onChange({ kind, columns: cols, amount: 75, unit: "percent", test: condition.test });
    else onChange({ kind, columns: cols, test: numberTest });
  };

  return (
    <div className={`flex flex-wrap items-center gap-1.5 rounded-lg border bg-white p-2 ${complete ? "border-ink-200" : "border-amber-300"}`}>
      <select className={small} value={condition.kind} onChange={(e) => setKind(e.target.value as Condition["kind"])}>
        <option value="column">Coluna</option>
        <option value="avg">Média de</option>
        <option value="sum">Soma de</option>
        <option value="atLeast">Pelo menos</option>
      </select>

      {condition.kind === "atLeast" && (
        <>
          <input
            className={`${small} w-16`}
            inputMode="decimal"
            value={Number.isFinite(condition.amount) ? String(condition.amount) : ""}
            onChange={(e) => onChange({ ...condition, amount: Number(e.target.value.replace(",", ".")) })}
          />
          <select className={small} value={condition.unit} onChange={(e) => onChange({ ...condition, unit: e.target.value as "count" | "percent" })}>
            <option value="percent">%</option>
            <option value="count">colunas</option>
          </select>
          <span className="text-xs text-ink-500">de</span>
        </>
      )}

      {condition.kind === "column" ? (
        <ColumnSelect
          value={condition.column}
          columns={columns}
          missing={missingColumns}
          onChange={(column) => {
            const info = columns.find((c) => c.name === column);
            const keepTest = condition.column !== "" && info?.type === columnInfo?.type;
            onChange({ ...condition, column, test: keepTest ? condition.test : defaultTest(info) });
          }}
        />
      ) : (
        <MultiColumnPicker
          value={condition.columns}
          columns={columns}
          filter={condition.kind === "atLeast" ? undefined : numeric}
          onChange={(cols) => onChange({ ...condition, columns: cols } as Condition)}
        />
      )}

      {condition.kind === "avg" || condition.kind === "sum" ? (
        <TestEditor test={condition.test} column={undefined} columns={columns} missing={missingColumns} fixedType onChange={(test) => onChange({ ...condition, test: test as typeof condition.test })} />
      ) : (
        <TestEditor test={condition.test} column={columnInfo} columns={columns} missing={missingColumns} onChange={(test) => onChange({ ...condition, test } as Condition)} />
      )}

      <button type="button" onClick={onRemove} className="ml-auto rounded-lg px-2 py-1 text-xs text-ink-400 hover:bg-red-50 hover:text-red-600" aria-label="Remover condição">
        ✕
      </button>
      {!complete && <p className="w-full text-[11px] text-amber-700">Condição incompleta — ainda não entra na regra.</p>}
    </div>
  );
}

function TestEditor({
  test,
  column,
  columns,
  missing,
  fixedType = false,
  onChange,
}: {
  test: CellTest;
  column: ColumnInfo | undefined;
  columns: ColumnInfo[];
  missing: string[];
  fixedType?: boolean;
  onChange: (test: CellTest) => void;
}) {
  return (
    <>
      {!fixedType && (
        <select className={small} value={test.type} onChange={(e) => onChange(testOfType(e.target.value as CellTest["type"]))} title="Como ler a célula">
          <option value="number">número</option>
          <option value="option">texto/opção</option>
          <option value="filled">preenchida?</option>
          <option value="date">data</option>
        </select>
      )}
      {test.type === "number" && (
        <>
          <select className={small} value={test.op} onChange={(e) => onChange({ ...test, op: e.target.value as typeof test.op })}>
            {Object.entries(NUMBER_OPS).map(([op, label]) => (
              <option key={op} value={op}>
                {label}
              </option>
            ))}
          </select>
          <ValueEditor type="number" value={test.value} columns={columns} missing={missing} onChange={(value) => onChange({ ...test, value })} />
          {test.op === "between" && (
            <>
              <span className="text-xs text-ink-500">e</span>
              <ValueEditor type="number" value={test.value2} columns={columns} missing={missing} onChange={(value2) => onChange({ ...test, value2 })} />
            </>
          )}
        </>
      )}
      {test.type === "date" && (
        <>
          <select className={small} value={test.op} onChange={(e) => onChange({ ...test, op: e.target.value as typeof test.op })}>
            {Object.entries(DATE_OPS).map(([op, label]) => (
              <option key={op} value={op}>
                {label}
              </option>
            ))}
          </select>
          <ValueEditor type="date" value={test.value} columns={columns} missing={missing} onChange={(value) => onChange({ ...test, value })} />
          {test.op === "between" && (
            <>
              <span className="text-xs text-ink-500">e</span>
              <ValueEditor type="date" value={test.value2} columns={columns} missing={missing} onChange={(value2) => onChange({ ...test, value2 })} />
            </>
          )}
        </>
      )}
      {test.type === "filled" && (
        <select className={small} value={test.op} onChange={(e) => onChange({ ...test, op: e.target.value as typeof test.op })}>
          {Object.entries(FILLED_OPS).map(([op, label]) => (
            <option key={op} value={op}>
              {label}
            </option>
          ))}
        </select>
      )}
      {test.type === "option" && (
        <>
          <select className={small} value={test.op} onChange={(e) => onChange({ ...test, op: e.target.value as typeof test.op })}>
            {Object.entries(OPTION_OPS).map(([op, label]) => (
              <option key={op} value={op}>
                {label}
              </option>
            ))}
          </select>
          <OptionValues values={test.values} known={column?.values ?? []} onChange={(values) => onChange({ ...test, values })} />
          {test.op === "contains" && <span className="text-[11px] text-amber-700">&ldquo;contém aprovado&rdquo; também pega &ldquo;Não aprovado&rdquo;</span>}
        </>
      )}
    </>
  );
}

function ValueEditor({
  type,
  value,
  columns,
  missing,
  onChange,
}: {
  type: "number" | "date";
  value: ValueRef | undefined;
  columns: ColumnInfo[];
  missing: string[];
  onChange: (value: ValueRef) => void;
}) {
  const kind = value?.kind === "edition" ? `edition:${value.which}` : (value?.kind ?? "value");
  return (
    <>
      <select
        className={small}
        value={kind}
        onChange={(e) => {
          const k = e.target.value;
          if (k === "value") onChange({ kind: "value", value: "" });
          else if (k === "column") onChange({ kind: "column", column: "" });
          else onChange({ kind: "edition", which: k === "edition:start" ? "start" : "end" });
        }}
      >
        <option value="value">{type === "number" ? "valor" : "data"}</option>
        <option value="column">outra coluna</option>
        {type === "date" && <option value="edition:start">início da edição</option>}
        {type === "date" && <option value="edition:end">fim da edição</option>}
      </select>
      {value?.kind === "value" &&
        (type === "number" ? (
          <input
            className={`${small} w-20`}
            inputMode="decimal"
            placeholder="0"
            value={String(value.value)}
            onChange={(e) => onChange({ kind: "value", value: e.target.value })}
          />
        ) : (
          <input type="date" className={small} value={String(value.value)} onChange={(e) => onChange({ kind: "value", value: e.target.value })} />
        ))}
      {value?.kind === "column" && (
        <ColumnSelect
          value={value.column}
          columns={columns}
          missing={missing}
          filter={(c) => (type === "number" ? c.type === "number" : c.type === "date")}
          onChange={(column) => onChange({ kind: "column", column })}
        />
      )}
    </>
  );
}

function OptionValues({
  values,
  known,
  onChange,
}: {
  values: string[];
  known: { value: string; count: number }[];
  onChange: (values: string[]) => void;
}) {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const has = (v: string) => values.some((x) => norm(x) === norm(v));
  const extra = values.filter((v) => !known.some((k) => norm(k.value) === norm(v)));
  return (
    <span className="flex flex-wrap items-center gap-1">
      {known.slice(0, 15).map((k) => (
        <button
          key={k.value}
          type="button"
          onClick={() => onChange(has(k.value) ? values.filter((v) => norm(v) !== norm(k.value)) : [...values, k.value])}
          className={`rounded-full border px-2 py-0.5 text-[12px] ${has(k.value) ? "border-brand-400 bg-brand-100 text-brand-800" : "border-ink-200 bg-white text-ink-600 hover:border-brand-300"}`}
          title={`${k.count} linha(s)`}
        >
          {k.value} <span className="text-ink-400">{k.count}</span>
        </button>
      ))}
      {extra.map((v) => (
        <button key={v} type="button" onClick={() => onChange(values.filter((x) => x !== v))} className="rounded-full border border-brand-400 bg-brand-100 px-2 py-0.5 text-[12px] text-brand-800">
          {v} ✕
        </button>
      ))}
      <input
        className={`${small} w-32`}
        placeholder="outro valor + Enter"
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const v = e.currentTarget.value.trim();
          if (v && !has(v)) onChange([...values, v]);
          e.currentTarget.value = "";
        }}
      />
    </span>
  );
}

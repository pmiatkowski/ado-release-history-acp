import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Choice } from "../shared/contracts.ts";

type Props = {
  label: string; options: Choice[]; value: string; onChange: (id: string) => void;
  placeholder: string; disabled?: boolean; required?: boolean;
};

export function SearchSelect({ label, options, value, onChange, placeholder, disabled, required }: Props) {
  const id = useId(), listId = `${id}-list`;
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(-1);
  const open = query !== null && !disabled;
  const selectedIndex = options.findIndex((option) => option.id === value);
  const selected = options[selectedIndex];
  const matches = useMemo(() => {
    const text = query?.trim().toLowerCase();
    if (!text) return options;
    const terms = text.split(/\s+/);
    return options.filter(({ name }) => {
      const lower = name.toLowerCase();
      return terms.every((term) => lower.includes(term));
    });
  }, [options, query]);
  const active = matches[highlight];
  const activeId = open && active ? `${listId}-${highlight}` : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
    else if (!open && document.activeElement === input.current) input.current?.select();
  }, [activeId, query, open]);

  function show() {
    setQuery("");
    setHighlight(selectedIndex);
  }
  function choose(option: Choice) {
    setQuery(null);
    if (option.id !== value) onChange(option.id);
  }
  function keyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && open) {
      e.preventDefault(); setQuery(null);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!open) show(); else if (active) choose(active);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const down = e.key === "ArrowDown";
      if (!open) setQuery("");
      const last = matches.length - 1;
      const from = open ? highlight : selectedIndex;
      const next = from < 0 ? (down ? 0 : last) : from + (down ? 1 : -1);
      setHighlight(Math.min(last, Math.max(0, next)));
    }
  }
  return <div className="search-select">
    <label htmlFor={id} id={`${id}-label`}>{label}</label>
    <div className="search-control">
      <input ref={input} id={id} role="combobox" autoComplete="off" spellCheck={false} disabled={disabled}
        aria-required={required} aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={activeId} placeholder={open ? "Type to search..." : placeholder}
        value={open ? query : selected?.name ?? ""} title={selected?.name}
        onFocus={show} onClick={() => { if (!open) show(); }} onBlur={() => setQuery(null)}
        onChange={(e) => { setQuery(e.target.value); setHighlight(0); }} onKeyDown={keyDown} />
      <button type="button" className="search-toggle" tabIndex={-1} disabled={disabled}
        aria-label={`${open ? "Hide" : "Show"} ${label.toLowerCase()} options`} aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()} onClick={() => {
          if (open) setQuery(null); else { input.current?.focus(); show(); }
        }}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="m3 6 5 5 5-5" /></svg></button>
    </div>
    {open && <div className="search-popup" onMouseDown={(e) => e.preventDefault()}>
      <ul role="listbox" id={listId} aria-labelledby={`${id}-label`}>
        {matches.map((option, i) => <li key={option.id} id={`${listId}-${i}`} role="option" aria-selected={option.id === value}
          data-active={i === highlight} onClick={() => choose(option)}>{option.name}</li>)}
      </ul>
      {!matches.length && <p role="status">No matching options</p>}
    </div>}
  </div>;
}

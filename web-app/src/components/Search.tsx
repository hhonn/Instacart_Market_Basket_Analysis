import { useId, useMemo, useRef, useState } from "react";
import { Dataset, Item, int, search } from "../data";

interface Props {
  ds: Dataset;
  onPick: (item: Item) => void;
  label: string;
  placeholder: string;
}

export function Search({ ds, onPick, label, placeholder }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const results = useMemo(() => search(ds, query), [ds, query]);

  const pick = (item: Item) => {
    onPick(item);
    setQuery("");
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="search">
      <label className="search-label" htmlFor={`${listId}-input`}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={`${listId}-input`}
        className="search-input"
        type="text"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${results[active].id}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, results.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && results[active]) {
            e.preventDefault();
            pick(results[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && query.trim() !== "" && (
        <ul className="search-list" id={listId} role="listbox">
          {results.length === 0 && <li className="search-empty">No match. Try a shorter word, like “yogurt”.</li>}
          {results.map((it, i) => (
            <li
              key={it.id}
              id={`${listId}-${it.id}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(it);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="search-name">{it.name}</span>
              <span className="search-meta">{it.group}</span>
              <span className="search-count">{int(it.count)} orders</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

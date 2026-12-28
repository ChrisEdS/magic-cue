"use client";

import { useRef, type KeyboardEvent, type Ref } from "react";

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return;
  if (typeof ref === "function") ref(value);
  else ref.current = value;
}

export function FilterField({
  value,
  onChange,
  placeholder,
  ariaLabel,
  clearLabel,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  clearLabel: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const localRef = useRef<HTMLInputElement>(null);

  function clear() {
    onChange("");
    localRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape" || !value) return;
    event.preventDefault();
    event.stopPropagation();
    clear();
  }

  return (
    <div className="filter-field">
      <input
        ref={(node) => {
          localRef.current = node;
          assignRef(inputRef, node);
        }}
        className="filter"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label={ariaLabel}
      />
      {value ? (
        <button
          type="button"
          className="filter-clear"
          aria-label={clearLabel}
          data-tooltip={clearLabel}
          onClick={clear}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

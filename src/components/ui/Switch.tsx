"use client";
import React from "react";

interface SwitchProps {
  checked?: boolean;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  /** Required: the visible setting label is rendered outside this component,
   *  so the checkbox needs an explicit accessible name (WCAG 4.1.2). */
  "aria-label"?: string;
  /** Optional id of the element describing what the toggle does. */
  "aria-describedby"?: string;
  id?: string;
  name?: string;
}

const Switch: React.FC<SwitchProps> = ({
  checked = false,
  onChange,
  disabled = false,
  id,
  name,
  ...aria
}) => {
  return (
    <label
      className={`relative inline-flex items-center flex-shrink-0 ${disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
    >
      <input
        type="checkbox"
        id={id}
        name={name}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        className="peer sr-only"
        {...aria}
      />
      <div
        aria-hidden="true"
        className={`
          relative w-11 h-6 rounded-full transition-all duration-300 ease-in-out
          peer-focus-visible:ring-2 peer-focus-visible:ring-purple-500 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-white dark:peer-focus-visible:ring-offset-zinc-900
          ${
            checked
              ? "bg-gradient-to-r from-purple-500 to-pink-500 shadow-[0_0_10px_rgba(168,85,247,0.3)]"
              : "bg-gray-200 dark:bg-gray-700"
          }
        `}
      >
        <div
          className="absolute top-[3px] w-[18px] h-[18px] rounded-full bg-white shadow-md flex items-center justify-center transition-all duration-300 ease-in-out"
          style={{
            left: checked ? "23px" : "3px",
          }}
        >
          {checked ? (
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M2 5.2L4.1 7.3L8.3 3.1"
                stroke="url(#switch-gradient)"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <defs>
                <linearGradient id="switch-gradient" x1="2" y1="3.1" x2="8.3" y2="7.3">
                  <stop stopColor="#a855f7" />
                  <stop offset="1" stopColor="#ec4899" />
                </linearGradient>
              </defs>
            </svg>
          ) : null}
        </div>
      </div>
    </label>
  );
};

export default Switch;

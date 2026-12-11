"use client";
import React from "react";

interface ModernSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxWidth?: string;
  className?: string;
}

export function ModernSearchInput({
  value,
  onChange,
  placeholder = "🔍 Search...",
  maxWidth,
  className,
}: ModernSearchInputProps) {
  return (
    <div
      className={`flex items-center relative w-full max-w-[${maxWidth || "300px"}] ${className || ""}`}
    >
      <input
        id="search-query"
        aria-label="Search posts, tags and descriptions"
        className={`
          w-full h-10 pl-10 pr-3.5 
          shadow-[0_0_0_1.5px_rgba(229,231,235,0.8),0_0_25px_-17px_rgba(0,0,0,0.1)]
          border-0 rounded-xl bg-white/90 dark:bg-gray-900/90
          outline-none text-gray-700 dark:text-gray-200
          transition-all duration-300 ease-in-out
          cursor-text z-0 text-sm
          placeholder:text-gray-400 dark:placeholder:text-gray-500
          hover:shadow-[0_0_0_2px_rgba(147,51,234,0.2),0px_0px_25px_-15px_rgba(0,0,0,0.1)]
          hover:-translate-y-0.5
          focus:shadow-[0_0_0_2px_rgba(147,51,234,0.3)]
        `}
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className={`
          absolute left-3.5 w-4 h-4 fill-gray-400 dark:fill-gray-500
          pointer-events-none z-10 transition-all duration-300
          peer-focus:fill-purple-600 peer-hover:fill-purple-600
        `}
      >
        <g>
          <path d="M21.53 20.47l-3.66-3.66C19.195 15.24 20 13.214 20 11c0-4.97-4.03-9-9-9s-9 4.03-9 9 4.03 9 9 9c2.215 0 4.24-.804 5.808-2.13l3.66 3.66c.147.146.34.22.53.22s.385-.073.53-.22c.295-.293.295-.767.002-1.06zM3.5 11c0-4.135 3.365-7.5 7.5-7.5s7.5 3.365 7.5 7.5-3.365 7.5-7.5 7.5-7.5-3.365-7.5-7.5z" />
        </g>
      </svg>
    </div>
  );
}

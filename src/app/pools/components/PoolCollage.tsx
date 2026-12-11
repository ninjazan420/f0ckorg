"use client";

import { useState } from "react";
import Image from "next/image";

interface PoolCollageProps {
  thumbnails: string[];
  className?: string;
}

export function PoolCollage({ thumbnails, className = "" }: PoolCollageProps) {
  const displayThumbs = thumbnails.slice(0, 4);

  if (displayThumbs.length === 0) {
    return (
      <div
        className={`bg-gradient-to-br from-purple-500/15 to-pink-500/15 ${className}`}
      />
    );
  }

  if (displayThumbs.length === 1) {
    return (
      <div className={`relative overflow-hidden ${className}`}>
        <Image
          src={displayThumbs[0]}
          alt="Pool cover"
          fill
          className="object-cover"
          unoptimized
        />
      </div>
    );
  }

  return (
    <div
      className={`grid grid-cols-2 grid-rows-2 gap-0.5 bg-gray-200/60 dark:bg-white/10 overflow-hidden ${className}`}
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div
          key={i}
          className="relative bg-white/40 dark:bg-white/5 overflow-hidden"
        >
          {displayThumbs[i] && (
            <Image
              src={displayThumbs[i]}
              alt={`Pool thumb ${i}`}
              fill
              className="object-cover"
              unoptimized
            />
          )}
        </div>
      ))}
    </div>
  );
}

"use client";
/* eslint-disable react-refresh/only-export-components -- the highlight shares its context hook with the select popup. */

/*
 * The gliding highlight idea comes from beUI's select (beUI, github.com/starc007/ui-components, MIT):
 * one shared-layout element that follows the active row. Base UI owns the active state here.
 */

import { motion } from "motion/react";
import * as React from "react";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { cn } from "@/lib/utils";

const GLIDE_SPRING = {
  type: "spring",
  stiffness: 360,
  damping: 32,
  mass: 0.6,
} as const;
const JUMP = { duration: 0 } as const;

interface SelectHighlightContextValue {
  /** Shared by every row of one popup, so the highlight glides between them. */
  layoutId: string;
  /** The keyboard moved the highlight: jump instead of trailing behind fast arrowing. */
  instant: boolean;
}

const SelectHighlightContext =
  React.createContext<SelectHighlightContextValue | null>(null);

export const SelectHighlightProvider = SelectHighlightContext.Provider;

export function useSelectHighlightId(): string {
  return `${React.useId()}-select-highlight`;
}

/** The highlight behind the active row. Render it only inside the highlighted item. */
export function SelectHighlight({
  className,
}: {
  className?: string;
}): React.ReactElement | null {
  const context = React.useContext(SelectHighlightContext);
  const reduce = useReducedMotion();
  if (!context) return null;
  return (
    <motion.span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-foreground/[0.07]",
        className,
      )}
      layoutId={context.layoutId}
      transition={reduce || context.instant ? JUMP : GLIDE_SPRING}
    />
  );
}

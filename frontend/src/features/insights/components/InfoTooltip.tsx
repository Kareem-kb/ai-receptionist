"use client"

import { CircleHelp } from 'lucide-react';
import { cn } from '@/shared/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip';

interface InfoTooltipProps {
  label: string;
  content: string;
  accessibleLabel: string;
  className?: string;
}

export function InfoTooltip({ label, content, accessibleLabel, className }: InfoTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        aria-label={accessibleLabel}
        className={cn(
          'inline-flex cursor-help items-center gap-1 text-start font-[inherit] text-[inherit]',
          className,
        )}
      >
        <span>{label}</span>
        <CircleHelp aria-hidden="true" className="size-3.5 shrink-0 opacity-65" />
      </TooltipTrigger>
      <TooltipContent className="max-w-72 text-pretty leading-relaxed">
        {content}
      </TooltipContent>
    </Tooltip>
  );
}

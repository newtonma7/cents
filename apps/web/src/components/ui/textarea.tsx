import * as React from "react"
import { cn } from "cn"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex min-h-[108px] w-full rounded-[9px] border border-input bg-background px-3 py-2.5 text-sm text-foreground transition-colors outline-none placeholder:text-[#a1a1aa] focus-visible:border-[#171717] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }

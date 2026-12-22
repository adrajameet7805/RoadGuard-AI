import { Check, Monitor, Moon, Sun } from "lucide-react";
import { Popover } from "@/components/ui/Popover";
import { ThemePreference, useTheme } from "@/hooks/useTheme";
import { cn } from "@/lib/cn";

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

export function ThemeMenu() {
  const { preference, theme, setPreference } = useTheme();
  const Current = preference === "system" ? Monitor : theme === "dark" ? Moon : Sun;
  return (
    <Popover
      label="Theme"
      triggerLabel={`Theme: ${preference}. Change theme`}
      triggerClassName="flex size-9 items-center justify-center rounded-sm text-fg-2 hover:bg-hover hover:text-fg"
      trigger={<Current className="size-4" aria-hidden="true" />}
      panelClassName="w-44 p-1"
    >
      {(close) => (
        <div role="radiogroup" aria-label="Theme">
          {OPTIONS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={preference === value}
              onClick={() => { setPreference(value); close(); }}
              className={cn("flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-sm hover:bg-hover", preference === value ? "text-fg" : "text-fg-2")}
            >
              <Icon className="size-4" aria-hidden="true" />
              <span className="flex-1 text-left">{label}</span>
              {preference === value && <Check className="size-4 text-primary-text" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

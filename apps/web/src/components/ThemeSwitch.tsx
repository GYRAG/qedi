import { t } from "../strings";
import { chooseTheme, useTheme, type Theme } from "../theme";
import { Icon } from "./ui";

const CHOICES = [
  { theme: "light", icon: "sun" },
  { theme: "dark", icon: "moon" },
] as const satisfies readonly { theme: Theme; icon: "sun" | "moon" }[];

/**
 * The theme switch, in the header of every screen (signed in or not): a sun for light and a moon for dark,
 * the current one filled. Picking one stores the choice, so it outlasts reloads and sign-in.
 */
export function ThemeSwitch() {
  const theme = useTheme();
  return (
    <div className="theme-switch" role="group" aria-label={t.theme.group}>
      {CHOICES.map((choice) => (
        <button
          key={choice.theme}
          type="button"
          data-theme-choice={choice.theme}
          aria-pressed={theme === choice.theme}
          aria-label={t.theme[choice.theme]}
          title={t.theme[choice.theme]}
          onClick={() => chooseTheme(choice.theme)}
        >
          <Icon name={choice.icon} />
        </button>
      ))}
    </div>
  );
}

import { cx } from '@promptalong/ui';
import { Link } from 'react-router';

/** "I am 18 or older and I agree to the Terms of Service and the Privacy Policy." (ADR-013) */
export function AgeTerms({
  checked,
  onChange,
  invalid,
  id = 'age-terms',
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  invalid: boolean;
  id?: string;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className={cx(
          'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm',
          invalid ? 'border-danger' : 'border-border',
        )}
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => {
            onChange(e.target.checked);
          }}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          className="mt-0.5 size-[18px] flex-none accent-[var(--c-accent)]"
          data-testid="age-terms"
        />
        <span>
          I am <b>18 or older</b> and I agree to the{' '}
          <Link to="/terms" target="_blank" className="text-accent underline">
            Terms of Service
          </Link>{' '}
          and the{' '}
          <Link to="/privacy" target="_blank" className="text-accent underline">
            Privacy Policy
          </Link>
          .
        </span>
      </label>
      {invalid ? (
        <p id={`${id}-error`} className="mt-1.5 text-xs text-danger" role="alert">
          Please confirm this first. PromptAlong is for people 18 and older.
        </p>
      ) : null}
    </div>
  );
}

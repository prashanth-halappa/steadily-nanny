/**
 * @module domains/timesheet/components/WeekProgressTracker
 *
 * Direction C's horizontal tracker inside the Hours status card:
 * Logged → Opened (or Changed) → Approved → Marked paid, driven by
 * `weekProgress`. There is no "Sent" step — hours are visible to the family
 * the moment they land (no submit, timesheet.schema.ts).
 *
 * Only a `done` step is lit (sage tick). `unknown` (a ledger or view stamp we
 * could not read) is drawn exactly like `todo` — never as done
 * (docs/11-MONEY.md §4's "never state an unknown fact" rule). The current
 * step is the bold one; for the parent, the current approved step reads as
 * the instruction "Approve".
 *
 * Presentation only. The sentences behind the steps (opened on, waiting for,
 * reopened because) stay under the tracker as the `hours-timeline-*` rows
 * `WeekTotal` already owns.
 */
import { Check } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useThemeColors } from '@/lib/design-tokens/useThemeColors';
import { Caption } from '@/src/components/ui/typography';
import type {
  WeekProgress,
  WeekProgressStep,
  WeekProgressStepKey,
} from '../utils/weekProgress';

interface WeekProgressTrackerProps {
  progress: WeekProgress;
  viewerRole: 'parent' | 'nanny';
  testID?: string;
}

type T = (key: string, options?: Record<string, unknown>) => string;

// One literal per key: the i18n key guard cannot read a template key.
function stepLabel(
  key: WeekProgressStepKey,
  state: WeekProgressStep['state'],
  viewerRole: 'parent' | 'nanny',
  t: T
): string {
  switch (key) {
    case 'logged':
      return t('progress.logged');
    case 'opened':
      return t('progress.opened');
    case 'changed':
      return t('progress.changed');
    case 'approved':
      return viewerRole === 'parent' && state === 'current'
        ? t('progress.approve')
        : t('progress.approved');
    case 'markedPaid':
      return t('progress.markedPaid');
  }
}

function stepA11y(state: WeekProgressStep['state'], step: string, t: T) {
  switch (state) {
    case 'done':
      return t('progress.stepDone', { step });
    case 'current':
      return t('progress.stepCurrent', { step });
    case 'todo':
      return t('progress.stepTodo', { step });
    case 'unknown':
      return t('progress.stepUnknown', { step });
  }
}

export function WeekProgressTracker({
  progress,
  viewerRole,
  testID = 'hours-progress',
}: WeekProgressTrackerProps) {
  const { t } = useTranslation('hours');
  const colors = useThemeColors();
  return (
    <View
      testID={testID}
      accessibilityLabel={t('progress.a11yLabel')}
      className="flex-row items-center gap-1.5"
    >
      {progress.steps.map((step, index) => {
        const label = stepLabel(step.key, step.state, viewerRole, t);
        const done = step.state === 'done';
        const isLast = index === progress.steps.length - 1;
        return (
          <View
            key={step.key}
            className={
              isLast
                ? 'flex-row items-center'
                : 'flex-1 flex-row items-center gap-1.5'
            }
          >
            <View
              testID={`hours-progress-step-${step.key}`}
              accessible
              accessibilityLabel={stepA11y(step.state, label, t)}
              className="flex-row items-center gap-1"
            >
              {done ? (
                <Check
                  testID={`hours-progress-step-${step.key}-check`}
                  size={14}
                  strokeWidth={3}
                  color={colors.success}
                />
              ) : null}
              <Caption
                testID={`hours-progress-step-${step.key}-label`}
                weight={step.state === 'current' ? 'bold' : 'semibold'}
                numberOfLines={1}
                style={{
                  color: done
                    ? colors.successInk
                    : step.state === 'current'
                      ? colors.foreground
                      : colors.mutedForeground,
                }}
              >
                {label}
              </Caption>
            </View>
            {isLast ? null : (
              <View
                className="h-0.5 flex-1 rounded-full"
                style={{
                  backgroundColor: done ? colors.success : colors.border,
                }}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}

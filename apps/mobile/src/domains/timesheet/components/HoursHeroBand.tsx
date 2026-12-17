/**
 * @module domains/timesheet/components/HoursHeroBand
 *
 * The Hours & pay header (Direction C, docs/design/screens-hours.md §2), on
 * the screen wash, in no card: the H1 and the settings gear, the subtitle
 * "<family> · <carer>" (the nanny sees just the family), the rate row slot
 * (`PayRateRow`, passed in by the week view), and the week arrows.
 *
 * The figure moved INTO the status card (`WeekTotal`'s `hero`), the week
 * shape to `WeekShapeRow` under that card, and the lead sentence was removed
 * (owner-approved; the card says the same thing). The title and the week
 * label are derived locally and paint on the first frame — the skeleton
 * reuses this band unchanged.
 *
 * Rendered inside each week view's `ListHeaderComponent` (not as a fixed
 * header above the list) so the brand wash flows behind it.
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { SettingsHeaderButton } from '@/src/components/ui/settings-header-button';
import { Body, H1, MetadataLabel } from '@/src/components/ui/typography';
import { WeekNavHeader } from '@/src/components/ui/week-nav-header';

interface HoursHeroBandProps {
  weekRangeLabel: string;
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  isPreviousDisabled?: boolean;
  isNextDisabled?: boolean;
  /** The week's household name, first half of the subtitle. */
  familyName?: string | null;
  /** Parent view only: whose hours these are. */
  carerName?: string | null;
  /** `PayRateRow`, or nothing. */
  rateRow?: ReactNode;
  /** Removed from this household — the screen SAYS her record stays rather
   * than just showing no buttons (screens-hours.md §6). */
  isPastMember?: boolean;
  testID?: string;
}

export function HoursHeroBand({
  weekRangeLabel,
  onPreviousWeek,
  onNextWeek,
  isPreviousDisabled = false,
  isNextDisabled = false,
  familyName = null,
  carerName = null,
  rateRow = null,
  isPastMember = false,
  testID = 'hours-hero-band',
}: HoursHeroBandProps) {
  const { t } = useTranslation('hours');

  return (
    <View testID={testID} className="mb-4 gap-3">
      {/* The gear is the only way into Settings from this tab (WP-C) — it
          rides the title line, not a row of its own. */}
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <H1 testID="hours-title">{t('title')}</H1>
          {familyName || carerName ? (
            <View className="flex-row flex-wrap items-center">
              {familyName ? (
                <Body
                  testID="hours-family-name"
                  weight="semibold"
                  className="text-primary"
                  numberOfLines={1}
                >
                  {familyName}
                </Body>
              ) : null}
              {familyName && carerName ? (
                <Body weight="semibold" className="text-primary">
                  {' · '}
                </Body>
              ) : null}
              {carerName ? (
                <Body
                  testID="hours-carer-name"
                  weight="semibold"
                  className="text-primary"
                  numberOfLines={1}
                >
                  {carerName}
                </Body>
              ) : null}
            </View>
          ) : null}
        </View>
        <SettingsHeaderButton />
      </View>
      {rateRow}
      <WeekNavHeader
        label={weekRangeLabel}
        onPreviousWeek={onPreviousWeek}
        onNextWeek={onNextWeek}
        previousAccessibilityLabel={t('previousWeek')}
        nextAccessibilityLabel={t('nextWeek')}
        isPreviousDisabled={isPreviousDisabled}
        isNextDisabled={isNextDisabled}
      />
      {isPastMember ? (
        <MetadataLabel
          testID="hours-past-member-note"
          className="text-muted-strong"
        >
          {t('pastMemberNote')}
        </MetadataLabel>
      ) : null}
    </View>
  );
}

export type { HoursHeroBandProps };

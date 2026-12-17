/**
 * @module domains/schedule/components/ScheduleMoreSheet
 *
 * The Schedule header's ⋯ (Direction C, D-S1/D-S6): the Agenda / Week /
 * Rhythm switch (same `calendar-view-*` ids, same persisted preference) and,
 * for a parent with gaps on screen, the once-only gap explainer plus
 * "Change our care hours". Navigating out hides the sheet first, then pushes
 * (GOLDEN #62: sheet handoffs hide, then move on).
 */
import { type Href, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { BottomSheetBase } from '@/src/components/custom/BottomSheetBase';
import { Button } from '@/src/components/ui/button';
import { MetadataLabel, Small } from '@/src/components/ui/typography';
import { CalendarViewSwitcher } from '@/src/domains/schedule/components/CalendarViewSwitcher';
import type { CalendarViewId } from '@/src/store/calendarViewStore';

export function ScheduleMoreSheet({
  visible,
  onDismiss,
  calendarView,
  onChangeView,
  showCoverExplainer,
}: {
  visible: boolean;
  onDismiss: () => void;
  calendarView: CalendarViewId;
  onChangeView: (view: CalendarViewId) => void;
  showCoverExplainer: boolean;
}) {
  const { t } = useTranslation('schedule');
  const router = useRouter();
  return (
    <BottomSheetBase
      sheetId="schedule-more"
      visible={visible}
      onDismiss={onDismiss}
      testID="schedule-more-sheet"
      fitContent
      showCloseButton
    >
      <View className="gap-4 px-6 pb-4">
        <View className="gap-2">
          <MetadataLabel className="text-muted-strong">
            {t('more.viewHeading')}
          </MetadataLabel>
          <CalendarViewSwitcher
            value={calendarView}
            onChange={view => {
              onChangeView(view);
              onDismiss();
            }}
          />
        </View>
        {showCoverExplainer ? (
          <View testID="schedule-uncovered-explainer" className="gap-2">
            <Small className="text-muted-foreground">
              {t('cover.explainer')}
            </Small>
            <Button
              testID="schedule-uncovered-hours-explainer"
              variant="ghost"
              size="sm"
              className="self-start"
              onPress={() => {
                onDismiss();
                router.push('/settings/children' as Href);
              }}
            >
              {t('cover.hoursWrong')}
            </Button>
          </View>
        ) : null}
      </View>
    </BottomSheetBase>
  );
}

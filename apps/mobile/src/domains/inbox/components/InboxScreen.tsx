/**
 * @module domains/inbox/components/InboxScreen
 *
 * "What needs my attention" — actionable rows for pending change requests,
 * pending schedule patterns, queried timesheet weeks, and submitted weeks
 * awaiting a parent's review. Deep-links into existing screens; no new
 * detail routes. Query failures surface ErrorState + retry — never the
 * empty-success copy.
 *
 * Direction C (Hybrid-Inbox): three segments split by `bucketOf` — On you
 * (default), Waiting on {name | the family | others}, Done (client-only v1).
 * Loading, error and the past-member refusal sit ABOVE the segments, never
 * behind one. Still cross-household: with more than one household, rows
 * group under family headings and keep their household overline.
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { illustrations } from '@/assets/illustrations';
import { SCREEN_CONTENT_STYLE, useThemeColors } from '@/lib/design-tokens';
import { usePullToRefresh } from '@/lib/layout/usePullToRefresh';
import { useTabBarScrollPadding } from '@/lib/layout/useTabBarScrollPadding';
import { ErrorState } from '@/src/components/custom/ErrorState';
import { PastMemberState } from '@/src/components/custom/PastMemberState';
import { Card } from '@/src/components/ui/card';
import { EmptyState } from '@/src/components/ui/empty-state';
import { LoadingIndicator } from '@/src/components/ui/loading-indicator';
import { ScreenHeader } from '@/src/components/ui/screen-header';
import { SettingsHeaderButton } from '@/src/components/ui/settings-header-button';
import { Body, DayGroup, Small } from '@/src/components/ui/typography';
import { EmergencyContactSheet } from '@/src/domains/household/components/EmergencyContactSheet';
import { useInboxItems } from '@/src/domains/inbox/hooks/useInboxItems';
import {
  bucketOf,
  counterpartOf,
  householdIdOf,
  type InboxBucket,
  type InboxItem,
} from '@/src/domains/inbox/utils/buildInboxItems';
import { hrefForItem } from '@/src/domains/inbox/utils/inboxItemCopy';
import { useActiveHousehold } from '@/src/hooks/queries/useActiveHousehold';
import { useHouseholdLookup } from '@/src/hooks/queries/useHouseholdById';
import { useIsOnboarded } from '@/src/hooks/queries/useIsOnboarded';
import { InboxRow } from './InboxRow';

// `ScreenHeader` owns the band's own top+horizontal padding (Rule H), so the
// ScrollView's contentContainerStyle can't also carry SCREEN_CONTENT_STYLE's
// `padding: 22` without doubling it — only its horizontal gutter is reused,
// below the header, same split TodayScreen's HEADER_STYLE/FEED_STYLE make.
const CONTENT_STYLE = {
  paddingHorizontal: SCREEN_CONTENT_STYLE.padding,
} as const;

const SEGMENT_ID: Record<InboxBucket, string> = {
  on_you: 'on-you',
  on_them: 'on-them',
  done: 'done',
};

type EmergencyItem = Extract<InboxItem, { kind: 'emergency_contact_missing' }>;

/** Rows in list order, grouped by household — first appearance decides the
 * group order, so the family with the most urgent row leads. */
function groupByHousehold(
  rows: readonly InboxItem[]
): { householdId: string | undefined; rows: InboxItem[] }[] {
  const groups: { householdId: string | undefined; rows: InboxItem[] }[] = [];
  for (const row of rows) {
    const householdId = householdIdOf(row);
    const group = groups.find(g => g.householdId === householdId);
    if (group) group.rows.push(row);
    else groups.push({ householdId, rows: [row] });
  }
  return groups;
}

export function InboxScreen() {
  const { t } = useTranslation('inbox');
  const router = useRouter();
  const colors = useThemeColors();
  const { households, pastHouseholds } = useActiveHousehold();
  const { timeZoneFor, nameFor } = useHouseholdLookup();
  const {
    items,
    doneItems = [],
    isLoading,
    isError,
    refetch,
  } = useInboxItems();
  const [segment, setSegment] = useState<InboxBucket>('on_you');
  const [sheetHouseholdId, setSheetHouseholdId] = useState<string | null>(null);
  // Layer 2 of the past-member design (see `ScreenHeader`'s `readOnly` docs):
  // the explanation lives once on Today's pinned card, and every other tab
  // showing household data carries the one-line reminder. Sourced from the
  // active household, exactly as `TodayScreen` does — the rows themselves can
  // span households, but the tab she is standing in is the one that answers
  // "why can't I act on any of this?".
  const { isPastMember } = useIsOnboarded();
  const { refreshControl } = usePullToRefresh();
  // A tab root now (WP-C), so the floating tab bar overlays the last rows
  // unless the scroll reserves its height — same reason every other tab
  // root does this.
  const tabBarScrollPadding = useTabBarScrollPadding();
  // Same multi-household count TodayScreen uses for its header suffix —
  // inverted here: name the household on a row only when more than one
  // would otherwise make identical rows look like a glitch (P8).
  const showHouseholdOnKind = households.length + pastHouseholds.length > 1;

  const onYouItems = items.filter(item => bucketOf(item) === 'on_you');
  const onThemItems = items.filter(item => bucketOf(item) === 'on_them');
  const shown =
    segment === 'on_you'
      ? onYouItems
      : segment === 'on_them'
        ? onThemItems
        : doneItems;

  // "Waiting on Andrea" only when everything waiting waits on the same one
  // person; "the family" when it all waits on the family; else "others".
  const counterparts = [...new Set(onThemItems.map(counterpartOf))];
  // Literal keys on purpose — locale-key-resolution only sees literal t()s.
  const only = counterparts.length === 1 ? counterparts[0] : undefined;
  const waitingSegment =
    only === undefined
      ? t('segments.onOthers')
      : only
        ? t('segments.onThem', { name: only })
        : t('segments.onFamily');
  const waitingSection =
    only === undefined
      ? t('sections.onOthers')
      : only
        ? t('sections.onThem', { name: only })
        : t('sections.onFamily');

  const segmentLabel = (bucket: InboxBucket): string => {
    if (bucket === 'done') return t('segments.done');
    const label = bucket === 'on_you' ? t('segments.onYou') : waitingSegment;
    const count = bucket === 'on_you' ? onYouItems.length : onThemItems.length;
    return count > 0 ? t('segments.withCount', { label, count }) : label;
  };

  // D18 — the missing-number row opens the shared sheet in place.
  const emergencyItems = items.filter(
    (item): item is EmergencyItem => item.kind === 'emergency_contact_missing'
  );
  const sheetItem =
    emergencyItems.find(item => item.householdId === sheetHouseholdId) ??
    emergencyItems[0];

  const pressItem = (item: InboxItem) => {
    if (item.kind === 'emergency_contact_missing') {
      setSheetHouseholdId(item.householdId);
      return;
    }
    router.push(hrefForItem(item));
  };

  const contextLine = !showHouseholdOnKind
    ? (households[0]?.name ?? undefined)
    : items.length > 0
      ? t('screenSubtitle')
      : undefined;

  return (
    <ScrollView
      testID="inbox-screen"
      className="flex-1 bg-background"
      contentContainerStyle={{
        paddingBottom: tabBarScrollPadding,
        flexGrow: 1,
      }}
      refreshControl={refreshControl}
    >
      <View className="min-h-full flex-1 gap-8">
        <ScreenHeader
          readOnly={isPastMember}
          testID="inbox-header"
          title={t('screenTitle')}
          contextLine={contextLine}
          trailingAction={<SettingsHeaderButton />}
        />

        {isLoading ? (
          <View className="flex-1 justify-center pb-12" style={CONTENT_STYLE}>
            <LoadingIndicator messages={[t('loading')]} />
          </View>
        ) : isError ? (
          <View
            testID="inbox-error"
            className="flex-1 justify-center pb-12"
            style={CONTENT_STYLE}
          >
            <ErrorState
              variant="network"
              onRetry={() => {
                refetch();
              }}
            />
          </View>
        ) : items.length === 0 && isPastMember ? (
          // "You're all caught up" is reassuring and false — there is no
          // household left to be caught up with. Only the empty case swaps:
          // rows can come from a household she is still in, and hiding those
          // behind a refusal would be the same lie pointing the other way.
          <PastMemberState
            testID="inbox-past-member"
            // Cross-namespace on purpose: `inbox` has no `pastMember` pair
            // yet, and this is the canonical wording. Swap to
            // `inbox:pastMember.*` the moment it lands — the description
            // still names time off, which is not what went quiet here.
            title={t('timeOff:pastMember.title')}
            description={t('timeOff:pastMember.description')}
          />
        ) : (
          <View className="flex-1 gap-4" style={CONTENT_STYLE}>
            <View
              testID="inbox-segments"
              accessibilityRole="tablist"
              className="flex-row rounded-chip p-1"
              style={{ backgroundColor: colors.chip.plum }}
            >
              {(['on_you', 'on_them', 'done'] as const).map(bucket => {
                const selected = bucket === segment;
                return (
                  <Pressable
                    key={bucket}
                    testID={`inbox-segment-${SEGMENT_ID[bucket]}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => setSegment(bucket)}
                    className={
                      selected
                        ? 'flex-1 items-center justify-center rounded-chip bg-card px-1'
                        : 'flex-1 items-center justify-center rounded-chip px-1'
                    }
                    style={{ minHeight: 36 }}
                  >
                    <Small
                      weight={selected ? 'bold' : 'semibold'}
                      numberOfLines={1}
                      className={
                        selected ? 'text-foreground' : 'text-muted-foreground'
                      }
                    >
                      {segmentLabel(bucket)}
                    </Small>
                  </Pressable>
                );
              })}
            </View>

            {shown.length === 0 ? (
              segment === 'on_you' ? (
                <View
                  testID="inbox-empty"
                  className="flex-1 justify-center pb-12"
                >
                  <EmptyState
                    variant="inline"
                    image={illustrations.emptyInbox}
                    title={t('emptyTitle')}
                    description={t('emptyBody')}
                  />
                </View>
              ) : (
                <Body
                  testID={`inbox-empty-${SEGMENT_ID[segment]}`}
                  className="text-muted-foreground"
                >
                  {segment === 'on_them' ? t('emptyOnThem') : t('emptyDone')}
                </Body>
              )
            ) : (
              <View testID="inbox-list" className="gap-3">
                {segment === 'on_you' ? (
                  <Body testID="inbox-lead" className="text-muted-foreground">
                    {t('lead', { count: onYouItems.length })}
                  </Body>
                ) : (
                  <DayGroup testID={`inbox-section-${SEGMENT_ID[segment]}`}>
                    {segment === 'on_them'
                      ? waitingSection
                      : t('sections.done')}
                  </DayGroup>
                )}
                {groupByHousehold(shown).map((group, groupIndex) => (
                  <View key={group.householdId ?? 'none'} className="gap-2">
                    {/* D3 — family headings only for a viewer in more than
                        one household; a row with no household id (a change
                        request) gets none. */}
                    {showHouseholdOnKind && group.householdId !== undefined ? (
                      <Small
                        testID={`inbox-family-${group.householdId}`}
                        weight="semibold"
                        className="text-muted-foreground"
                      >
                        {nameFor(group.householdId) || t('common:theFamily')}
                      </Small>
                    ) : null}
                    {/* The group card owns the lift via Card's internal
                        useElevation; rows stay flat inside it per Rule D. */}
                    <Card className="overflow-hidden p-0">
                      {group.rows.map((item, index) => {
                        const householdId = householdIdOf(item);
                        return (
                          <InboxRow
                            key={`${item.kind}-${item.id}`}
                            item={item}
                            isFirst={index === 0}
                            primaryAction={
                              segment === 'on_you' &&
                              groupIndex === 0 &&
                              index === 0
                            }
                            // Deliberately cross-household (module doc) —
                            // each row formats in ITS OWN household's zone,
                            // never a single one applied to the whole list.
                            timeZone={timeZoneFor(householdId)}
                            // `change_request` has no household id — keep
                            // the plain kind label even for a
                            // multi-household viewer.
                            householdName={
                              showHouseholdOnKind && householdId !== undefined
                                ? nameFor(householdId)
                                : undefined
                            }
                            onPress={() => pressItem(item)}
                          />
                        );
                      })}
                    </Card>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
      </View>
      {sheetItem ? (
        <EmergencyContactSheet
          visible={sheetHouseholdId === sheetItem.householdId}
          onDismiss={() => setSheetHouseholdId(null)}
          householdId={sheetItem.householdId}
          householdName={sheetItem.householdName}
        />
      ) : null}
    </ScrollView>
  );
}

/**
 * @module tests/unit/domains/notification/i18n/pushCatalog.test
 *
 * Missed-hours push copy (forgotten clock-in recovery) rendered through the
 * real catalogue.
 */
import { describe, expect, it } from 'bun:test';
import { createNotificationI18n } from '../../../../../src/domains/notification/i18n';
import en from '../../../../../src/domains/notification/i18n/en.json';
import es from '../../../../../src/domains/notification/i18n/es.json';

const missed = {
  day: 'Tuesday',
  start: '9:00 AM',
  end: '5:00 PM',
};
const added = { name: 'Sam', hours: '3h 30m', date: '4 Dec' };

function flatten(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null
      ? flatten(v, `${prefix}${k}.`)
      : [`${prefix}${k}`]
  );
}

function values(obj: object): string[] {
  return Object.values(obj).flatMap(v =>
    typeof v === 'object' && v !== null ? values(v) : [String(v)]
  );
}

describe('missedHours push copy', () => {
  it('renders the exact English strings', () => {
    const { t } = createNotificationI18n('en');
    expect(t('missedHours.title')).toBe('Shift not logged yet');
    expect(t('missedHours.body', missed)).toBe(
      "Tuesday's 9:00 AM – 5:00 PM shift isn't logged yet. Add the hours whenever you're ready."
    );
  });

  it('renders the exact Spanish strings', () => {
    const { t } = createNotificationI18n('es');
    expect(t('missedHours.title')).toBe('Turno sin registrar');
    expect(t('missedHours.body', { ...missed, day: 'martes' })).toBe(
      'El turno del martes, 9:00 AM – 5:00 PM, aún no está registrado. Añade las horas cuando quieras.'
    );
  });
});

describe('hoursAddedByParent push copy', () => {
  it('renders the exact English strings', () => {
    const { t } = createNotificationI18n('en');
    expect(t('hoursAddedByParent.title')).toBe('Hours added');
    expect(t('hoursAddedByParent.body', added)).toBe(
      'Sam added 3h 30m on 4 Dec.'
    );
  });

  it('renders the exact Spanish strings', () => {
    const { t } = createNotificationI18n('es');
    expect(t('hoursAddedByParent.title')).toBe('Horas añadidas');
    expect(t('hoursAddedByParent.body', added)).toBe(
      'Sam añadió 3h 30m el 4 Dec.'
    );
  });
});

describe('catalogue invariants', () => {
  it('falls back to English for an unknown or missing locale', () => {
    for (const locale of ['xx', undefined, '']) {
      const { t } = createNotificationI18n(locale);
      expect(t('missedHours.title')).toBe('Shift not logged yet');
      expect(t('hoursAddedByParent.title')).toBe('Hours added');
    }
  });

  it('en and es have identical key sets', () => {
    expect(flatten(es).sort()).toEqual(flatten(en).sort());
  });

  it('no catalogue string contains an exclamation mark', () => {
    for (const v of [...values(en), ...values(es)]) {
      expect(v).not.toContain('!');
    }
  });
});

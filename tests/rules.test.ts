import { expect, test } from 'vitest';
import {
  dueDate, formatDate, formatMoney, formatNumber, localNow, monthLabel, parseMoney, parseMonth, parseQuantity,
  pdfFileName, previousMonth, totalCents,
} from '../src/rules.js';

test('local time is Sao Paulo, not UTC', () => {
  expect(localNow(new Date('2027-01-01T02:00:00Z'))).toEqual({ date: '2026-12-31', month: '2026-12', hour: 23 });
});
test('months', () => {
  expect(previousMonth('2027-01')).toBe('2026-12');
  expect(monthLabel('2026-12')).toBe('december/2026');
  expect(pdfFileName('2026-12')).toBe('december-2026.pdf');
});
test('dates', () => {
  expect(formatDate('2027-01-01')).toBe('01/01/2027');
  expect(dueDate('2027-01-01')).toBe('2027-01-05');
  expect(dueDate('2027-01-05')).toBe('2027-01-05');
  expect(dueDate('2027-01-06')).toBe('2027-01-06');
});
test('number and money format', () => {
  expect(formatNumber(27)).toBe('00027');
  expect(formatMoney(100000)).toBe('U$1000,00');
  expect(formatMoney(5)).toBe('U$0,05');
  expect(totalCents([{ description: 'a', unitPriceCents: 150, quantity: 3 }])).toBe(450);
});
test.each([['1000', 100000], ['1000,50', 100050], ['1000.50', 100050], [' 10,5 ', 1050]] as const)('parseMoney accepts %s', (t, v) => {
  expect(parseMoney(t)).toBe(v);
});
test.each(['1.000', '1,000', '1.000,00', '0', '-5', 'abc', ''])('parseMoney refuses %j', (t) => {
  expect(parseMoney(t)).toBeNull();
});
test('quantity and month input', () => {
  expect(parseQuantity('2')).toBe(2);
  expect(parseQuantity('0')).toBeNull();
  expect(parseQuantity('1.5')).toBeNull();
  expect(parseMonth('2027-01')).toBe('2027-01');
  expect(parseMonth('2027-13')).toBeNull();
});

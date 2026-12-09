// The words for each part a person can turn on (Settings, Features; version 2.1), written out so each can be translated.
import type { Feature } from '../../core/features.ts';

export const FEATURE_NAMES: Record<Feature, string> = {
  plan: 'Plan',
  worth: 'Net worth',
  goals: 'Goals',
  due: 'Due items',
  udhaar: 'Udhaar',
  insights: 'Insights and cash flow',
};

export const FEATURE_TEXT: Record<Feature, string> = {
  plan: 'Net worth, goals and the due list, each a tab you can turn off below. Adds Plan to the bottom bar.',
  worth: 'What you own and owe, and how it moves. A tab in Plan, and on the Overview.',
  goals: 'What you are saving for. A tab in Plan.',
  due: 'One-off payments and to-dos with a date, and the calendar file. A tab in Plan.',
  udhaar: 'Money lent and borrowed with friends, outside groups.',
  insights: 'Charts of your spending, and money in and out each month.',
};

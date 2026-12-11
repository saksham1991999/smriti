import { PET_STATES, addDays, buildLocalPlan, planWidgetItems, type PetState, type WidgetPlanItem, type WidgetSnapshot } from '@smriti/app-core';
import type { MessageKey } from '@smriti/i18n';

import { nameOf, subjectOfItem } from '../features/plan/model';
import { localPlanInput } from '../features/plan/store';
import type { SmritiApp } from './app';
import { Reviews } from './reviews';

/**
 * The live parts of the widget snapshot (NTF-09, NTF-10), gathered from the device: the pet's
 * state, today's due cards from the FSRS queue, today's plan (the plan store's, with every item
 * kind, through app-core `planWidgetItems`) and the exam countdown from the server plan.
 * `SmritiApp.writeWidget` adds the rest.
 */
export interface WidgetData {
  petState: PetState;
  dueCards: number;
  planItems: WidgetPlanItem[];
  exam: WidgetSnapshot['exam'];
}

const isPetState = (s: string): s is PetState => (PET_STATES as readonly string[]).includes(s);

export async function widgetData(app: SmritiApp): Promise<WidgetData> {
  const st = app.store.getState();
  const locale = app.ui.getState().locale;
  const today = app.today();

  // The review queue's cards for today, so the widget counts what the review screen offers (memory-labs §5.1).
  const dueCards = (await new Reviews(app).queue()).cards.length;

  // Today's plan: the one Home and HOME-02 show (server or device), else a fresh device plan.
  const { plan: cur, doneIds } = app.planStore.getState();
  const current = cur !== null && cur.day >= today;
  const plan = current ? cur : buildLocalPlan(await localPlanInput(app));
  // Done ids belong to the store's plan day: a plan from yesterday says nothing about today's items.
  const done = current ? doneIds : new Set<string>();
  const open = { ...plan, items: plan.items.filter((i) => !done.has(i.id)) };
  const planItems = planWidgetItems(open, {
    locale,
    t: (key, vars) => app.t(key as MessageKey, vars),
    nameOf: nameOf(app),
    subjectFamily: (i) => subjectOfItem(app, i).family,
  });
  const days = plan.exam?.daysLeft;

  return {
    petState: st.pet && isPetState(st.pet.state) ? st.pet.state : 'happy',
    dueCards,
    planItems,
    // The countdown comes from the server plan's exam; without a date the large widget shows
    // "Set your exam date" rather than a made-up countdown.
    exam: plan.exam && typeof days === 'number' ? { name: plan.exam.examName[locale], target_date: addDays(today, days), date_precision: 'day' } : null,
  };
}

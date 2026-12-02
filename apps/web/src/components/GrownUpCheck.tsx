/**
 * PAY-03 grown-up check: before a learner under 18 checks out, ask whether a parent or guardian
 * is paying. Under-13s (R15) never see a price, so they get the no-price body and the way into
 * Parent mode instead of checkout. A 13 to 17 year old can also [Send to my parent] (`onSend`):
 * the host makes a PAY-17 payment link the parent opens without signing in. No verification
 * happens here; the bank verifies the payer.
 */
import { Button, Dialog } from "@smriti/ui-web";
import { useServices } from "../boot/context";
import { useI18n } from "../lib/i18n";
import { usePriceValues } from "../lib/pricing";

export function GrownUpCheck(p: {
  open: boolean;
  /** Under-13: no price, and "yes" opens Parent mode. */
  child: boolean;
  eligible: boolean;
  onYes: () => void;
  onClose: () => void;
  /** [Send to my parent] (13 to 17, web): shown between [Yes] and [Not now]. */
  onSend?: () => void;
  sending?: boolean;
}) {
  const s = useServices();
  const { t } = useI18n();
  const pv = usePriceValues();
  const body = p.child
    ? t("me_money:WEB-09.grown_up_body_no_price")
    : p.eligible
      ? t("me_money:PAY-03.body", pv)
      : t("me_money:PAY-03.body_not_eligible", pv);
  const yes = {
    label: p.child ? t("me_money:WEB-09.grown_up_open_parent") : t("me_money:PAY-03.yes"),
    onPress: () => {
      s.analytics.track("grownup_check_answered", { answer: "parent_here" });
      p.onYes();
    },
  };
  const cancel = { label: t("me_money:PAY-03.not_now"), onPress: p.onClose };
  return (
    <Dialog
      open={p.open}
      onOpenChange={(o) => !o && p.onClose()}
      title={t("me_money:PAY-03.title")}
      description={body}
      confirm={p.onSend ? undefined : yes}
      cancel={p.onSend ? undefined : cancel}
      // With [Send] the three buttons are the children, in reading and focus order; hide the empty row.
      className={p.onSend ? "[&>div:last-child:empty]:hidden" : undefined}
      testID="pay-03"
    >
      {p.onSend && (
        <div className="mt-2 flex flex-col gap-2.5">
          <Button label={yes.label} onPress={yes.onPress} testID="pay-03-yes" />
          <Button label={t("me_money:PAY-03.send")} variant="secondary" icon="ShareNetwork" loading={p.sending} onPress={p.onSend} testID="pay-03-send" />
          <Button label={cancel.label} variant="ghost" onPress={cancel.onPress} />
        </div>
      )}
    </Dialog>
  );
}

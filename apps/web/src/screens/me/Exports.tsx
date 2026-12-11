/**
 * ME-23 exports: the student's PDF books and their copy of their data (SET-11, PRD §16.4). A ready
 * export opens through its signed link; the data copy is asked for once a day. The panel is the
 * whole screen but the top bar, so tests can render it without a router.
 */
import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ApiError } from "@smriti/api-client";
import { Button, Card, EmptyState, Text, TopBar, PageMain } from "@smriti/ui-web";
import { useServices } from "../../boot/context";
import {
  exportLink,
  requestDataExport,
  useExports,
  useExportsRefresh,
  type ExportItem,
} from "../../lib/exports";
import { useI18n } from "../../lib/i18n";

function sizeLabel(bytes: number | null | undefined): string {
  if (!bytes) return "";
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

export function Exports() {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <>
      <TopBar title={t("me_money:ME-23.title")} onBack={() => void navigate({ to: "/me" })} />
      <ExportsPanel />
    </>
  );
}

export function ExportsPanel() {
  const { t, locale } = useI18n();
  const s = useServices();
  const list = useExports();
  const refresh = useExportsRefresh();
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const requestCopy = async () => {
    setRequesting(true);
    setNotice(null);
    try {
      await requestDataExport(s);
      refresh();
    } catch (err) {
      const limited = err instanceof ApiError && err.code === "export_limit";
      setNotice(t(limited ? "me_money:SET-11.export_limit" : "me_money:SET-11.export_failed"));
    } finally {
      setRequesting(false);
    }
  };

  const open = async (item: ExportItem) => {
    setOpening(item.id);
    setNotice(null);
    try {
      const url = await exportLink(s, item.id);
      if (url) window.open(url, "_blank", "noopener");
      else setNotice(t("me_money:ME-23.expired"));
    } catch {
      setNotice(t("me_money:ME-23.failed"));
    } finally {
      setOpening(null);
    }
  };

  const statusLine = (item: ExportItem): string => {
    if (item.status === "queued" || item.status === "rendering") return t("me_money:ME-23.making");
    if (item.status === "expired") return t("me_money:ME-23.expired");
    if (item.status === "failed") return t("me_money:ME-23.failed");
    if (item.kind === "data_export") return t("me_money:NTF-01.data_export_ready");
    return t("me_money:ME-23.ready", { pages: item.pages ?? 0, size: sizeLabel(item.bytes) });
  };

  const rows = list.data ?? [];

  return (
    <PageMain id="main" className="flex flex-col gap-4">
      <Card tone="tint">
        <div className="flex flex-col gap-3">
          <Text variant="label">{t("me_money:SET-11.export")}</Text>
          <Button
            variant="secondary"
            label={t("me_money:SET-11.export")}
            loading={requesting}
            disabled={requesting}
            onPress={() => void requestCopy()}
            testID="request-data-copy"
          />
          <div role="status">
            {notice && (
              <Text variant="caption" tone="muted">
                {notice}
              </Text>
            )}
          </div>
        </div>
      </Card>

      {list.isError ? (
        <div className="flex flex-col gap-3">
          <Text variant="body">{t("me_money:ME-23.failed")}</Text>
          <Button variant="secondary" label={t("me_money:ME-23.try_again")} onPress={() => void list.refetch()} />
        </div>
      ) : rows.length === 0 && !list.isPending ? (
        <EmptyState text={t("me_money:ME-23.empty")} />
      ) : (
        <ul className="flex flex-col gap-3" aria-label={t("me_money:ME-23.title")}>
          {rows.map((item) => (
            <li key={item.id} data-testid="export-row">
              <Card>
                <div className="flex flex-col gap-2">
                  <Text variant="label">
                    {item.kind === "data_export"
                      ? t("me_money:SET-11.export_row")
                      : t("me_money:ME-23.row_pdf")}
                  </Text>
                  <Text variant="caption" tone="muted">
                    {statusLine(item)}
                  </Text>
                  {item.status === "ready" && item.expires_at && (
                    <Text variant="caption" tone="muted">
                      {t("me_money:ME-23.expires", {
                        date: new Date(item.expires_at).toLocaleDateString(locale === "hi" ? "hi-IN" : "en-IN"),
                      })}
                    </Text>
                  )}
                  {item.status === "ready" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      label={t("me_money:ME-23.open")}
                      loading={opening === item.id}
                      disabled={opening !== null}
                      onPress={() => void open(item)}
                    />
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </PageMain>
  );
}

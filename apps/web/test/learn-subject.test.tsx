/**
 * LRN-01: a subject with no chapters says so, and a filter that hides every chapter offers All.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UIProvider } from "@smriti/ui-web";
import { I18nProvider, ensureNamespaces, preloadLocale } from "../src/lib/i18n";
import { SubjectScreen } from "../src/screens/learn/Learn";

const subject = vi.hoisted(() => ({ id: "maths", name: "Maths", family: "maths", chapters: [] as unknown[] }));

vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  useNavigate: () => vi.fn(),
  useParams: () => ({ subjectId: "maths" }),
}));
vi.mock("../src/lib/content", async (orig) => ({
  ...(await orig<object>()),
  useCatalog: () => ({ isError: false, isPending: false, subjects: [subject], refetch: vi.fn() }),
}));
vi.mock("../src/lib/queries", async (orig) => ({
  ...(await orig<object>()),
  useTopicStatuses: () => ({ data: new Map() }),
}));

function renderSubject() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider brand={{ en: "Smriti", hi: "स्मृति" }}>
        <UIProvider locale="en">
          <SubjectScreen />
        </UIProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeAll(async () => {
  await preloadLocale("en");
  await ensureNamespaces(["learn"], "en");
});

describe("subject screen empty states (LRN-01)", () => {
  it("says the subject has no chapters yet under All, without pointing at All", async () => {
    subject.chapters = [];
    renderSubject();
    expect(await screen.findByTestId("subject-empty")).toHaveTextContent("No chapters here yet.");
    expect(screen.queryByText(/Try "All"/)).toBeNull();
  });

  it("points back to All when a filter hides every chapter", async () => {
    subject.chapters = [{ id: "c1", name: "Algebra", unit: "u1", index: 0, topics: [] }];
    renderSubject();
    await userEvent.click(screen.getByText("In progress"));
    expect(await screen.findByTestId("subject-empty")).toHaveTextContent('Nothing here yet. Try "All".');
  });
});

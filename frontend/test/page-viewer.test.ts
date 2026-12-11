import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import PageViewer from "../src/components/PageViewer.vue";
import type { Job } from "@shared/types";

const job: Job = {
  id: "11111111-1111-1111-1111-111111111111",
  uid: 1,
  username: "tester",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  status: "done",
  stage: "done",
  progress: { percent: 100, current: 3, total: 3, stage: "done" },
  input: { name: "demo.pdf", size: 1000, format: "pdf", source: "fnos" },
  options: {
    imageFormat: "jpeg",
    width: 1240,
    quality: 90,
    grayscale: false,
    pageRange: "",
    output: "library",
    keepPages: true,
    zip: true,
  },
  output: {
    dir: "/vol1/out/demo",
    pageCount: 3,
    width: 1240,
    height: 1754,
    bytes: 1000,
  },
};

describe("PageViewer", () => {
  it("navigates with the keyboard and closes with Escape", async () => {
    const wrapper = mount(PageViewer, {
      props: { job, page: 1 },
      global: { stubs: { teleport: true } },
    });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(wrapper.emitted("update:page")?.[0]).toEqual([2]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(wrapper.emitted("update:page")).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(wrapper.emitted("close")).toHaveLength(1);
    wrapper.unmount();
  });

  it("disables next on the last page", async () => {
    const wrapper = mount(PageViewer, {
      props: { job, page: 3 },
      global: { stubs: { teleport: true } },
    });
    const next = wrapper.findAll("button").find((button) => button.text().includes("下一页"));
    expect(next?.attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });
});

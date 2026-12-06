import type { ToxicType } from "./scenarios";

// A small client for Toxiproxy's admin API (step 10). No app imports: the CLI
// and the e2e suite use it too.

export type Toxic = { name: string; type: string; stream: string; attributes: Record<string, number> };
export type ProxyState = { name: string; listen: string; upstream: string; enabled: boolean; toxics: Toxic[] };

export class Toxiproxy {
  constructor(
    private readonly url: string,
    readonly proxy: string,
  ) {}

  private async call(path: string, method = "GET", body?: unknown) {
    const response = await fetch(this.url + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(`Toxiproxy ${method} ${path}: ${response.status} ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  }

  state(): Promise<ProxyState> {
    return this.call(`/proxies/${this.proxy}`) as Promise<ProxyState>;
  }

  setLink(up: boolean) {
    return this.call(`/proxies/${this.proxy}`, "POST", { enabled: up });
  }

  /** Add a toxic, or change the one with this name. Downstream: what the browser receives. */
  async setToxic(name: string, type: ToxicType, attributes: Record<string, number>) {
    const { toxics } = await this.state();
    if (toxics.some((t) => t.name === name)) {
      return this.call(`/proxies/${this.proxy}/toxics/${name}`, "POST", { attributes });
    }
    return this.call(`/proxies/${this.proxy}/toxics`, "POST", { name, type, stream: "downstream", toxicity: 1, attributes });
  }

  async removeToxic(name: string) {
    const { toxics } = await this.state();
    if (toxics.some((t) => t.name === name)) await this.call(`/proxies/${this.proxy}/toxics/${name}`, "DELETE");
  }

  /** Every toxic off, link up. */
  async reset() {
    const { toxics } = await this.state();
    for (const t of toxics) await this.call(`/proxies/${this.proxy}/toxics/${t.name}`, "DELETE");
    await this.setLink(true);
  }
}

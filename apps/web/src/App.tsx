import { useEffect, useState } from "react";
import { io } from "socket.io-client";

const API_URL = "/api/v1/items";
const SOCKET_URL = "http://localhost:3000";

// Greenkettle Pharmacy Group seeded company
const COMPANY_ID = "3923aa28-e669-471e-b8e6-4b384f6146df";

const headers = {
  "Content-Type": "application/json",
  "x-company-id": COMPANY_ID,
  "x-actor-ref": "stockroom-local-test-actor"
};

type Item = {
  id: string;
  itemName: string;
  genericName?: string | null;
  manufacturer?: string | null;
  form?: string | null;
  strength?: string | null;
  pack?: string | null;
  hsnCode?: string | null;
  barcode?: string | null;
  isActive: boolean;
};

type StockUpdateEvent = {
  companyId: string;
  itemId: string;
  locationId: string;
  updatedAt: string;
};

const emptyForm = {
  itemName: "",
  genericName: "",
  manufacturer: "",
  form: "",
  strength: "",
  pack: "",
  hsnCode: "",
  barcode: ""
};

async function fetchStock(itemId: string): Promise<string> {
  const response = await fetch(
    `/api/v1/stock-on-hand?itemId=${encodeURIComponent(itemId)}`,
    { headers }
  );

  if (!response.ok) {
    throw new Error("Could not load stock quantity.");
  }

  const data = await response.json();
  return data.onHand ?? "0.000";
}

function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [stockByItem, setStockByItem] = useState<Record<string, string>>({});
  const [form, setForm] = useState(emptyForm);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [socketStatus, setSocketStatus] = useState("Connecting...");

  async function loadItems(searchTerm = search) {
    setLoading(true);
    setError("");

    try {
      const response = await fetch(
        `${API_URL}?search=${encodeURIComponent(searchTerm)}`,
        { headers }
      );

      if (!response.ok) {
        throw new Error("Could not load items. Check company authorization.");
      }

      const data: Item[] = await response.json();
      setItems(data);

      const stockResults = await Promise.all(
        data.map(async item => {
          try {
            const quantity = await fetchStock(item.id);
            return [item.id, quantity] as const;
          } catch {
            return [item.id, "—"] as const;
          }
        })
      );

      setStockByItem(Object.fromEntries(stockResults));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  // Initial item loading
  useEffect(() => {
    loadItems("");
  }, []);

  // Socket.io live stock updates
  useEffect(() => {
    const socket = io(SOCKET_URL, {
      auth: {
        companyId: COMPANY_ID,
        actorRef: "stockroom-local-test-actor"
      }
    });

    socket.on("connect", () => {
      setSocketStatus("Live updates connected");
    });

    socket.on("disconnect", () => {
      setSocketStatus("Live updates disconnected");
    });

    socket.on("connect_error", error => {
      console.error("Socket connection error:", error.message);
      setSocketStatus("Live updates unavailable");
    });

    socket.on("stock:updated", async (event: StockUpdateEvent) => {
      if (event.companyId !== COMPANY_ID) {
        return;
      }

      try {
        const quantity = await fetchStock(event.itemId);

        setStockByItem(previous => ({
          ...previous,
          [event.itemId]: quantity
        }));
      } catch (err) {
        console.error("Could not refresh stock:", err);
      }
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  function updateField(field: keyof typeof emptyForm, value: string) {
    setForm(previous => ({ ...previous, [field]: value }));
  }

  async function saveItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    try {
      const response = await fetch(
        editingId ? `${API_URL}/${editingId}` : API_URL,
        {
          method: editingId ? "PATCH" : "POST",
          headers,
          body: JSON.stringify(form)
        }
      );

      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "Could not save item.");
      }

      setForm(emptyForm);
      setEditingId(null);
      await loadItems(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  }

  function editItem(item: Item) {
    setEditingId(item.id);
    setForm({
      itemName: item.itemName || "",
      genericName: item.genericName || "",
      manufacturer: item.manufacturer || "",
      form: item.form || "",
      strength: item.strength || "",
      pack: item.pack || "",
      hsnCode: item.hsnCode || "",
      barcode: item.barcode || ""
    });

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function discontinueItem(id: string) {
    if (!window.confirm("Are you sure you want to discontinue this item?")) {
      return;
    }

    try {
      const response = await fetch(`${API_URL}/${id}/discontinue`, {
        method: "PATCH",
        headers
      });

      if (!response.ok) {
        throw new Error("Could not discontinue item.");
      }

      await loadItems(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    }
  }

  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: 24, fontFamily: "Arial, sans-serif", color: "#243047" }}>
      <header style={{ marginBottom: 28 }}>
        <p style={{ color: "#16845b", fontWeight: "bold" }}>STOCKROOM</p>
        <h1>Item Management</h1>
        <p>Manage pharmacy items, pack sizes and product information.</p>

        <p style={{ color: socketStatus === "Live updates connected" ? "#16845b" : "#c07820", fontSize: 14 }}>
          ● {socketStatus}
        </p>
      </header>

      <section style={{ background: "#f5f8f7", padding: 20, borderRadius: 12, marginBottom: 28 }}>
        <h2>{editingId ? "Edit item" : "Add new item"}</h2>

        <form onSubmit={saveItem}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
            {(
              [
                ["itemName", "Item name *"],
                ["genericName", "Generic name"],
                ["manufacturer", "Manufacturer"],
                ["form", "Form (tablet, syrup, etc.)"],
                ["strength", "Strength"],
                ["pack", "Pack size"],
                ["hsnCode", "HSN code"],
                ["barcode", "Barcode"]
              ] as const
            ).map(([field, label]) => (
              <label key={field} style={{ display: "block", fontSize: 14, fontWeight: "bold" }}>
                {label}
                <input
                  value={form[field]}
                  onChange={event => updateField(field, event.target.value)}
                  required={field === "itemName"}
                  style={{ display: "block", width: "100%", boxSizing: "border-box", padding: 11, marginTop: 6, border: "1px solid #cbd5d1", borderRadius: 7 }}
                />
              </label>
            ))}
          </div>

          <div style={{ display: "flex", gap: 10, marginTop: 18, flexWrap: "wrap" }}>
            <button type="submit" style={{ background: "#16845b", color: "white", padding: "12px 22px", border: 0, borderRadius: 7 }}>
              {editingId ? "Update item" : "Save item"}
            </button>

            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setForm(emptyForm);
                }}
                style={{ padding: "12px 22px", borderRadius: 7, border: "1px solid #aaa" }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      </section>

      <section>
        <h2>Item list</h2>

        <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter") loadItems(search);
            }}
            placeholder="Search name, generic name or barcode..."
            style={{ flex: 1, minWidth: 0, padding: 12, border: "1px solid #cbd5d1", borderRadius: 7 }}
          />

          <button onClick={() => loadItems(search)} style={{ padding: "12px 18px", background: "#243047", color: "white", border: 0, borderRadius: 7 }}>
            Search
          </button>
        </div>

        {error && <p style={{ color: "#c0392b" }}>{error}</p>}
        {loading && <p>Loading items...</p>}

        {!loading && items.length === 0 && (
          <p>No items found. Add your first item above.</p>
        )}

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
            <thead>
              <tr style={{ background: "#edf2ef" }}>
                <th style={{ padding: 12 }}>Item</th>
                <th style={{ padding: 12 }}>Generic name</th>
                <th style={{ padding: 12 }}>Manufacturer</th>
                <th style={{ padding: 12 }}>Pack</th>
                <th style={{ padding: 12 }}>Stock on hand</th>
                <th style={{ padding: 12 }}>Barcode</th>
                <th style={{ padding: 12 }}>Status</th>
                <th style={{ padding: 12 }}>Actions</th>
              </tr>
            </thead>

            <tbody>
              {items.map(item => (
                <tr key={item.id} style={{ borderBottom: "1px solid #e1e7e3" }}>
                  <td style={{ padding: 12 }}>{item.itemName}</td>
                  <td style={{ padding: 12 }}>{item.genericName || "-"}</td>
                  <td style={{ padding: 12 }}>{item.manufacturer || "-"}</td>
                  <td style={{ padding: 12 }}>{item.pack || "-"}</td>
                  <td style={{ padding: 12, fontWeight: "bold", color: "#16845b" }}>
                    {stockByItem[item.id] ?? "Loading..."}
                  </td>
                  <td style={{ padding: 12 }}>{item.barcode || "-"}</td>
                  <td style={{ padding: 12 }}>
                    {item.isActive ? "Active" : "Discontinued"}
                  </td>
                  <td style={{ padding: 12, whiteSpace: "nowrap" }}>
                    <button onClick={() => editItem(item)} style={{ marginRight: 8 }}>
                      Edit
                    </button>
                    {item.isActive && (
                      <button onClick={() => discontinueItem(item.id)}>
                        Discontinue
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

export default App;
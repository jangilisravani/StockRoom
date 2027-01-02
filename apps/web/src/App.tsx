import { useCallback, useEffect, useState } from "react";
import { io } from "socket.io-client";

const API_BASE_URL = "https://stockroom-v51o.onrender.com/api/v1";
const API_URL = `${API_BASE_URL}/items`;
const SOCKET_URL = "https://stockroom-v51o.onrender.com";
const COMPANY_ID = "3923aa28-e669-471e-b8e6-4b384f6146df";

const headers = {
  "Content-Type": "application/json",
  "x-company-id": COMPANY_ID,
  "x-actor-ref": "stockroom-local-test-actor",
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

type PurchaseOrderItem = {
  id: string;
  itemId: string;
  orderedQuantity: string;
  receivedQuantity: string;
  item: {
    itemName: string;
  };
};

type PurchaseOrder = {
  id: string;
  orderNumber: string;
  status: string;
  supplier: {
    name: string;
  };
  items: PurchaseOrderItem[];
};

type StockTransfer = {
  id: string;
  status: string;
  sourceLocationId: string;
  destinationLocationId: string;
  lines: {
    id: string;
    itemId: string;
    quantity: string;
    item?: {
      itemName: string;
    };
  }[];
};

type StockMovement = {
  id: string;
  itemId: string;
  locationId: string;
  movementType: string;
  signedQuantity: string;
  batchNumber: string | null;
  expiryDate: string | null;
  createdAt: string;
};

type ExpiryBatch = {
  itemId: string;
  itemName: string;
  locationId: string;
  locationName: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
};

type StockCountLine = {
  id: string;
  itemId: string;
  systemQuantity: string;
  countedQuantity: string | null;
  variance: string | null;
  item?: {
    itemName: string;
  };
};

type StockCount = {
  id: string;
  locationId: string;
  status: "DRAFT" | "COMPLETED";
  createdAt: string;
  completedAt: string | null;
  lines: StockCountLine[];
};

const receivingLocations = [
  { id: "location-2cfde99d-b968-42c2-82ab-e6668c9dcbf9", name: "Store 01" },
  { id: "location-6437916c-75e0-479f-a0af-978e7767aa04", name: "Store 02" },
  { id: "location-ebf8ab91-4d60-4564-a933-001160a55818", name: "Store 03" },
  { id: "location-bde8c859-4801-49aa-b3b6-1dbd87a1f5c3", name: "Store 04" },
  { id: "location-b48eccf5-f2a4-4ee4-9c2f-b89947c867e7", name: "Store 05" },
  { id: "location-3725d539-cd7c-47f3-a7d4-b1be14cb8365", name: "Store 06" },
  { id: "location-57cfa18b-dd2d-47a0-9d7a-377242ca20c8", name: "Satpur Warehouse" },
];

const emptyForm = {
  itemName: "",
  genericName: "",
  manufacturer: "",
  form: "",
  strength: "",
  pack: "",
  hsnCode: "",
  barcode: "",
};

async function fetchStock(itemId: string): Promise<string> {
  const response = await fetch(
    `${API_BASE_URL}/stock-on-hand?itemId=${encodeURIComponent(itemId)}`,
    { headers },
  );

  if (!response.ok) {
    throw new Error("Could not load stock quantity.");
  }

  const data = await response.json();
  return data.onHand ?? "0.000";
}

function App() {
  const [activePage, setActivePage] = useState("Dashboard");

  const [items, setItems] = useState<Item[]>([]);
  const [stockByItem, setStockByItem] = useState<Record<string, string>>({});
  const [form, setForm] = useState(emptyForm);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [socketStatus, setSocketStatus] = useState("Connecting...");

  const [expiryBatches, setExpiryBatches] = useState<ExpiryBatch[]>([]);
  const [expiryLoading, setExpiryLoading] = useState(false);
  const [expiryError, setExpiryError] = useState("");

  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [poLoading, setPoLoading] = useState(false);
  const [poError, setPoError] = useState("");
  const [receiptMessage, setReceiptMessage] = useState("");

  const [selectedPOId, setSelectedPOId] = useState("");
  const [selectedReceiptItemId, setSelectedReceiptItemId] = useState("");
  const [receiptLocationId, setReceiptLocationId] = useState(
    receivingLocations[0].id,
  );
  const [receiptQuantity, setReceiptQuantity] = useState("");
  const [receiptBatchNumber, setReceiptBatchNumber] = useState("");
  const [receiptExpiryDate, setReceiptExpiryDate] = useState("");
  const [receiptUnitCost, setReceiptUnitCost] = useState("");

  // Stock Transfer state
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferError, setTransferError] = useState("");
  const [transferMessage, setTransferMessage] = useState("");

  const [sourceLocationId, setSourceLocationId] = useState(
    receivingLocations[0].id,
  );
  const [destinationLocationId, setDestinationLocationId] = useState(
    receivingLocations[1].id,
  );
  const [transferItemId, setTransferItemId] = useState("");
  const [transferQuantity, setTransferQuantity] = useState("");

  // Stock Counts state
  const [stockCounts, setStockCounts] = useState<StockCount[]>([]);
  const [activeStockCount, setActiveStockCount] =
    useState<StockCount | null>(null);
  const [stockCountLocationId, setStockCountLocationId] = useState(
    receivingLocations[0].id,
  );
  const [stockCountLoading, setStockCountLoading] = useState(false);
  const [stockCountError, setStockCountError] = useState("");
  const [stockCountMessage, setStockCountMessage] = useState("");
  const [countedQuantities, setCountedQuantities] = useState<
    Record<string, string>
  >({});

  const loadItems = useCallback(async (searchTerm: string) => {
    setLoading(true);
    setError("");

    try {
      const response = await fetch(
        `${API_URL}?search=${encodeURIComponent(searchTerm)}`,
        { headers },
      );

      if (!response.ok) {
        throw new Error("Could not load items. Check company authorization.");
      }

      const data: Item[] = await response.json();
      setItems(data);

      const stockResults = await Promise.all(
        data.map(async (item) => {
          try {
            const quantity = await fetchStock(item.id);
            return [item.id, quantity] as const;
          } catch {
            return [item.id, "—"] as const;
          }
        }),
      );

      setStockByItem(Object.fromEntries(stockResults));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadItems("");
  }, [loadItems]);

  // Live stock updates
  useEffect(() => {
    const socket = io(SOCKET_URL, {
      auth: {
        companyId: COMPANY_ID,
        actorRef: "stockroom-local-test-actor",
      },
    });

    socket.on("connect", () => {
      setSocketStatus("Live updates connected");
    });

    socket.on("disconnect", () => {
      setSocketStatus("Live updates disconnected");
    });

    socket.on("connect_error", (err) => {
      console.error("Socket connection error:", err.message);
      setSocketStatus("Live updates unavailable");
    });

    socket.on("stock:updated", async (event: StockUpdateEvent) => {
      if (event.companyId !== COMPANY_ID) return;

      try {
        const quantity = await fetchStock(event.itemId);

        setStockByItem((previous) => ({
          ...previous,
          [event.itemId]: quantity,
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
    setForm((previous) => ({
      ...previous,
      [field]: value,
    }));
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
          body: JSON.stringify(form),
        },
      );

      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "Could not save item.");
      }

      setForm(emptyForm);
      setEditingId(null);
      await loadItems(search);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong.",
      );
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
      barcode: item.barcode || "",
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
        headers,
      });

      if (!response.ok) {
        throw new Error("Could not discontinue item.");
      }

      await loadItems(search);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong.",
      );
    }
  }

  // Load purchase orders
  async function loadPurchaseOrders() {
    setPoLoading(true);
    setPoError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/purchase-orders`,
        { headers },
      );

      if (!response.ok) {
        throw new Error("Could not load purchase orders.");
      }

      const data: PurchaseOrder[] = await response.json();
      setPurchaseOrders(data);
    } catch (err) {
      setPoError(
        err instanceof Error
          ? err.message
          : "Could not load purchase orders.",
      );
    } finally {
      setPoLoading(false);
    }
  }

  // Load in-transit transfers
  async function loadTransfers() {
    setTransferLoading(true);
    setTransferError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/stock-transfers/in-transit`,
        { headers },
      );

      if (!response.ok) {
        throw new Error("Could not load in-transit transfers.");
      }

      const data = await response.json();

      const incomingLines = Array.isArray(data.items)
        ? data.items
        : [];

      const groupedTransfers = new Map<string, StockTransfer>();

      for (const record of incomingLines) {
        const transfer = record.transfer;

        if (!transfer?.id) continue;

        if (!groupedTransfers.has(transfer.id)) {
          groupedTransfers.set(transfer.id, {
            id: transfer.id,
            status: "DISPATCHED",
            sourceLocationId: transfer.sourceLocationId,
            destinationLocationId: transfer.destinationLocationId,
            lines: [],
          });
        }

        groupedTransfers.get(transfer.id)!.lines.push({
          id: record.id,
          itemId: record.itemId,
          quantity: record.quantity,
        });
      }

      const incoming = Array.from(groupedTransfers.values());

      setTransfers((previous) => {
        const drafts = previous.filter(
          (transfer) => transfer.status === "DRAFT",
        );

        const combined = [...drafts, ...incoming];

        return combined.filter(
          (transfer, index, self) =>
            index === self.findIndex(
              (entry) => entry.id === transfer.id,
            ),
        );
      });
    } catch (err) {
      setTransferError(
        err instanceof Error ? err.message : "Could not load transfers.",
      );
    } finally {
      setTransferLoading(false);
    }
  }

  function getLocationName(locationId: string) {
    return (
      receivingLocations.find((location) => location.id === locationId)
        ?.name || locationId
    );
  }

  // Load batch-wise expiry information
  async function loadExpiryBatches() {
    setExpiryLoading(true);
    setExpiryError("");

    try {
      const allMovements: StockMovement[] = [];
      let cursor = "";

      while (true) {
        const url = cursor
          ? `${API_BASE_URL}/stock-movements?limit=100&cursor=${encodeURIComponent(cursor)}`
          : `${API_BASE_URL}/stock-movements?limit=100`;

        const response = await fetch(url, { headers });

        if (!response.ok) {
          throw new Error("Could not load stock movements.");
        }

        const data = await response.json();

        allMovements.push(...(data.items || []));

        if (!data.nextCursor) {
          break;
        }

        cursor = data.nextCursor;
      }

      const batchMap = new Map<string, ExpiryBatch>();

      for (const movement of allMovements) {
        if (!movement.batchNumber || !movement.expiryDate) {
          continue;
        }

        const expiryDate = movement.expiryDate.slice(0, 10);

        const key = [
          movement.itemId,
          movement.locationId,
          movement.batchNumber,
          expiryDate,
        ].join("|");

        const existing = batchMap.get(key);

        if (existing) {
          existing.quantity += Number(movement.signedQuantity);
        } else {
          const item = items.find(
            (entry) => entry.id === movement.itemId,
          );

          batchMap.set(key, {
            itemId: movement.itemId,
            itemName: item?.itemName || "Unknown item",
            locationId: movement.locationId,
            locationName: getLocationName(movement.locationId),
            batchNumber: movement.batchNumber,
            expiryDate,
            quantity: Number(movement.signedQuantity),
          });
        }
      }

      const batches = Array.from(batchMap.values()).filter(
        (batch) => batch.quantity > 0,
      );

      setExpiryBatches(batches);
    } catch (err) {
      setExpiryError(
        err instanceof Error
          ? err.message
          : "Could not load expiry information.",
      );
    } finally {
      setExpiryLoading(false);
    }
  }

  // Load all stock count sessions
  async function loadStockCounts() {
    setStockCountLoading(true);
    setStockCountError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/stock-counts`,
        { headers },
      );

      if (!response.ok) {
        throw new Error("Could not load stock counts.");
      }

      const data = await response.json();
      const records = Array.isArray(data)
        ? data
        : data.items || data.stockCounts || [];

      setStockCounts(records);
    } catch (err) {
      setStockCountError(
        err instanceof Error ? err.message : "Could not load stock counts.",
      );
    } finally {
      setStockCountLoading(false);
    }
  }

  // Load one stock count session
  async function loadStockCount(id: string) {
    setStockCountError("");
    setStockCountMessage("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/stock-counts/${id}`,
        { headers },
      );

      if (!response.ok) {
        throw new Error("Could not load stock count details.");
      }

      const result = await response.json();
      const count: StockCount = result.stockCount || result;

      setActiveStockCount(count);

      const quantities: Record<string, string> = {};

      for (const line of count.lines || []) {
        quantities[line.id] =
          line.countedQuantity === null
            ? ""
            : String(line.countedQuantity);
      }

      setCountedQuantities(quantities);
    } catch (err) {
      setStockCountError(
        err instanceof Error
          ? err.message
          : "Could not load stock count details.",
      );
    }
  }

  // Create a new stock count session
  async function createStockCount(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setStockCountError("");
    setStockCountMessage("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/stock-counts`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            locationId: stockCountLocationId,
          }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
            result.message ||
            "Could not create stock count.",
        );
      }

      const created: StockCount = result.stockCount || result;

      setStockCountMessage("Stock count session created successfully.");
      await loadStockCounts();
      await loadStockCount(created.id);
    } catch (err) {
      setStockCountError(
        err instanceof Error
          ? err.message
          : "Could not create stock count.",
      );
    }
  }

  // Save counted quantity for a stock count line
  async function saveStockCountLine(lineId: string) {
    setStockCountError("");
    setStockCountMessage("");

    const quantity = countedQuantities[lineId];

    if (quantity === undefined || quantity.trim() === "") {
      setStockCountError("Enter the counted quantity before saving.");
      return;
    }

    if (!Number.isFinite(Number(quantity)) || Number(quantity) < 0) {
      setStockCountError("Enter a valid quantity.");
      return;
    }

    try {
      const response = await fetch(
        `${API_BASE_URL}/stock-counts/${activeStockCount?.id}/lines/${lineId}`,
        {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            countedQuantity: quantity,
          }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
            result.message ||
            "Could not save counted quantity.",
        );
      }

      setStockCountMessage("Counted quantity saved successfully.");

      if (activeStockCount) {
        await loadStockCount(activeStockCount.id);
      }
    } catch (err) {
      setStockCountError(
        err instanceof Error
          ? err.message
          : "Could not save counted quantity.",
      );
    }
  }

  // Complete stock count and post stock adjustments
  async function completeStockCount() {
    if (!activeStockCount) return;

    const incompleteLines = (activeStockCount.lines || []).filter(
      (line) =>
        line.countedQuantity === null ||
        line.countedQuantity === undefined,
    );

    if (incompleteLines.length > 0) {
      setStockCountError(
        "Enter and save counted quantities for all items first.",
      );
      return;
    }

    if (
      !window.confirm(
        "Complete this stock count? Stock differences will be adjusted.",
      )
    ) {
      return;
    }

    setStockCountError("");
    setStockCountMessage("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/stock-counts/${activeStockCount.id}/complete`,
        {
          method: "POST",
          headers,
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
            result.message ||
            "Could not complete stock count.",
        );
      }

      setStockCountMessage(
        "Stock count completed and adjustments posted.",
      );

      await loadStockCounts();
      await loadStockCount(activeStockCount.id);
      await loadItems(search);
    } catch (err) {
      setStockCountError(
        err instanceof Error
          ? err.message
          : "Could not complete stock count.",
      );
    }
  }

  // Load page-specific information
  // Load page-specific information
useEffect(() => {
  if (
    activePage === "Purchase Orders" ||
    activePage === "Receiving"
  ) {
    void loadPurchaseOrders();
  }

  if (activePage === "Stock Counts") {
    void loadStockCounts();
    setActiveStockCount(null);
    setStockCountError("");
    setStockCountMessage("");
  }

  if (activePage === "Transfers") {
    void loadTransfers();
  }

  if (activePage === "Expiry Management") {
    void loadExpiryBatches();
  }
}, [activePage]);

  // Submit stock receipt
  async function submitReceipt(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setPoError("");
    setReceiptMessage("");

    const selectedPO = purchaseOrders.find(
      (order) => order.id === selectedPOId,
    );

    const selectedItem = selectedPO?.items.find(
      (item) => item.itemId === selectedReceiptItemId,
    );

    if (!selectedPO || !selectedItem) {
      setPoError("Please select a purchase order and item.");
      return;
    }

    const remaining =
      Number(selectedItem.orderedQuantity) -
      Number(selectedItem.receivedQuantity);

    const quantity = Number(receiptQuantity);

    if (!Number.isFinite(quantity) || quantity <= 0) {
      setPoError("Enter a valid receiving quantity.");
      return;
    }

    if (quantity > remaining) {
      setPoError(
        `Over-receipt rejected. Only ${remaining} units are remaining.`,
      );
      return;
    }

    try {
      const response = await fetch(
        `${API_BASE_URL}/purchase-orders/${selectedPOId}/receipts`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            locationId: receiptLocationId,
            items: [
              {
                itemId: selectedReceiptItemId,
                quantity: receiptQuantity,
                ...(receiptBatchNumber
                  ? { batchNumber: receiptBatchNumber }
                  : {}),
                ...(receiptExpiryDate
                  ? { expiryDate: receiptExpiryDate }
                  : {}),
                ...(receiptUnitCost
                  ? { unitCost: receiptUnitCost }
                  : {}),
              },
            ],
          }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
            result.message ||
            "Could not receive stock.",
        );
      }

      setReceiptMessage("Stock received successfully!");
      setReceiptQuantity("");
      setReceiptBatchNumber("");
      setReceiptExpiryDate("");
      setReceiptUnitCost("");

      await loadPurchaseOrders();
      await loadItems(search);
    } catch (err) {
      setPoError(
        err instanceof Error
          ? err.message
          : "Could not receive stock.",
      );
    }
  }

  // Create stock transfer
  async function createTransfer(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setTransferError("");
    setTransferMessage("");

    if (sourceLocationId === destinationLocationId) {
      setTransferError(
        "Source and destination locations must be different.",
      );
      return;
    }

    if (!transferItemId || Number(transferQuantity) <= 0) {
      setTransferError("Select an item and enter a valid quantity.");
      return;
    }

    try {
      const response = await fetch(
        `${API_BASE_URL}/stock-transfers`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            sourceLocationId,
            destinationLocationId,
            lines: [
              {
                itemId: transferItemId,
                quantity: transferQuantity,
              },
            ],
          }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
            result.message ||
            "Could not create transfer.",
        );
      }

      const created: StockTransfer = result.transfer || result;

      setTransfers((previous) => [created, ...previous]);

      setTransferMessage(
        "Transfer created successfully. It is now a draft.",
      );

      setTransferQuantity("");
      setTransferItemId("");

      await loadItems(search);
    } catch (err) {
      setTransferError(
        err instanceof Error
          ? err.message
          : "Could not create transfer.",
      );
    }
  }

  // Dispatch or receive stock transfer
  async function performTransferAction(
    transferId: string,
    action: "dispatch" | "receive",
  ) {
    setTransferError("");
    setTransferMessage("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/stock-transfers/${transferId}/${action}`,
        {
          method: "POST",
          headers,
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ||
            result.message ||
            `Could not ${action} transfer.`,
        );
      }

      setTransferMessage(
        action === "dispatch"
          ? "Transfer dispatched successfully."
          : "Transfer received successfully.",
      );

      if (action === "dispatch") {
        setTransfers((previous) =>
          previous.map((transfer) =>
            transfer.id === transferId
              ? { ...transfer, status: "DISPATCHED" }
              : transfer,
          ),
        );
      } else {
        setTransfers((previous) =>
          previous.filter((transfer) => transfer.id !== transferId),
        );
      }

      await loadTransfers();
      await loadItems(search);
    } catch (err) {
      setTransferError(
        err instanceof Error
          ? err.message
          : `Could not ${action} transfer.`,
      );
    }
  }

  const activeItems = items.filter((item) => item.isActive).length;
  const discontinuedItems = items.length - activeItems;

  const totalStock = Object.values(stockByItem).reduce(
    (total, quantity) => total + (Number(quantity) || 0),
    0,
  );

  const navigation = [
    { name: "Dashboard", icon: "▦" },
    { name: "Inventory", icon: "▤" },
    { name: "Purchase Orders", icon: "▣" },
    { name: "Receiving", icon: "⇩" },
    { name: "Transfers", icon: "⇄" },
    { name: "Stock Counts", icon: "☷" },
    { name: "Expiry Management", icon: "◷" },
  ];

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const expiringSoonCount = expiryBatches.filter((batch) => {
    const expiry = new Date(`${batch.expiryDate}T00:00:00`);
    const days = Math.ceil(
      (expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24),
    );

    return days >= 0 && days <= 60 && batch.quantity > 0;
  }).length;

  const expiredCount = expiryBatches.filter((batch) => {
    const expiry = new Date(`${batch.expiryDate}T00:00:00`);
    return expiry < today && batch.quantity > 0;
  }).length;

  return (
    <div className="dashboard-layout">
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div>
            <h2>StockRoom</h2>
            <p className="sidebar-subtitle">PHARMACY MANAGEMENT</p>
          </div>
        </div>

        <div className="sidebar-section">WORKSPACE</div>

        <nav>
          {navigation.map((nav) => (
            <button
              key={nav.name}
              className={`sidebar-link ${
                activePage === nav.name ? "active" : ""
              }`}
              onClick={() => setActivePage(nav.name)}
            >
              <span>{nav.icon}</span>
              {nav.name}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-section">ORGANIZATION</div>
          <p>Greenkettle Pharmacy Group</p>
          <small>Inventory Management System</small>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <span className="topbar-label">
              GREENKETTLE PHARMACY GROUP
            </span>
            <p>Inventory Management Workspace</p>
          </div>

          <div className="status-badge">
            <span>●</span> {socketStatus}
          </div>
        </header>

        <section className="page-heading">
          <div>
            <p className="eyebrow">OVERVIEW</p>
            <h1>{activePage}</h1>
            <p className="page-description">
              Monitor and manage pharmacy inventory from one place.
            </p>
          </div>

          {activePage === "Inventory" && (
            <button
              className="primary-button"
              onClick={() => {
                setEditingId(null);
                setForm(emptyForm);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              + Add New Item
            </button>
          )}
        </section>

        {(activePage === "Inventory" || activePage === "Dashboard") && (
          <section className="stats-grid">
            <div className="stat-card">
              <p className="stat-label">Total Items</p>
              <h2 className="stat-value">{items.length}</h2>
              <span>Products in inventory</span>
            </div>

            <div className="stat-card">
              <p className="stat-label">Active Items</p>
              <h2 className="stat-value">{activeItems}</h2>
              <span>Currently active products</span>
            </div>

            <div className="stat-card">
              <p className="stat-label">Discontinued</p>
              <h2 className="stat-value">{discontinuedItems}</h2>
              <span>Inactive products</span>
            </div>

            <div className="stat-card">
              <p className="stat-label">Total Stock</p>
              <h2 className="stat-value">
                {totalStock.toLocaleString("en-IN", {
                  maximumFractionDigits: 2,
                })}
              </h2>
              <span>Sum of loaded stock quantities</span>
            </div>
          </section>
        )}

        {activePage === "Inventory" ? (
          <>
            <section className="content-card">
              <div className="card-heading">
                <div>
                  <h2>{editingId ? "Edit Item" : "Add New Item"}</h2>
                  <p>
                    Enter product information to manage your pharmacy
                    inventory.
                  </p>
                </div>
              </div>

              <form onSubmit={saveItem}>
                <div className="form-grid">
                  {(
                    [
                      ["itemName", "Item name *"],
                      ["genericName", "Generic name"],
                      ["manufacturer", "Manufacturer"],
                      ["form", "Form (tablet, syrup, etc.)"],
                      ["strength", "Strength"],
                      ["pack", "Pack size"],
                      ["hsnCode", "HSN code"],
                      ["barcode", "Barcode"],
                    ] as const
                  ).map(([field, label]) => (
                    <label className="form-field" key={field}>
                      {label}
                      <input
                        value={form[field]}
                        onChange={(event) =>
                          updateField(field, event.target.value)
                        }
                        required={field === "itemName"}
                        placeholder={`Enter ${label.replace(" *", "").toLowerCase()}`}
                      />
                    </label>
                  ))}
                </div>

                <div className="form-actions">
                  <button type="submit" className="primary-button">
                    {editingId ? "Update Item" : "Save Item"}
                  </button>

                  {editingId && (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setEditingId(null);
                        setForm(emptyForm);
                      }}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            </section>

            <section className="content-card">
              <div className="card-heading">
                <div>
                  <h2>Inventory Items</h2>
                  <p>
                    View and manage your registered pharmacy products.
                  </p>
                </div>
                <span className="item-count">{items.length} items</span>
              </div>

              <div className="search-row">
                <input
                  className="search-input"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void loadItems(search);
                  }}
                  placeholder="Search item, generic name or barcode..."
                />

                <button
                  className="secondary-button"
                  onClick={() => void loadItems(search)}
                >
                  Search
                </button>

                <button
                  className="secondary-button"
                  onClick={() => {
                    setSearch("");
                    void loadItems("");
                  }}
                >
                  Reset
                </button>
              </div>

              {error && <p className="error-message">{error}</p>}
              {loading && <p>Loading inventory items...</p>}

              {!loading && items.length === 0 && (
                <p>No items found. Add your first item above.</p>
              )}

              <div className="table-container">
                <table className="inventory-table">
                  <thead>
                    <tr>
                      <th>ITEM DETAILS</th>
                      <th>MANUFACTURER</th>
                      <th>PACK</th>
                      <th>STOCK ON HAND</th>
                      <th>STATUS</th>
                      <th>ACTIONS</th>
                    </tr>
                  </thead>

                  <tbody>
                    {items.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.itemName}</strong>
                          <small>{item.genericName || "—"}</small>
                        </td>

                        <td>{item.manufacturer || "—"}</td>
                        <td>{item.pack || "—"}</td>

                        <td>
                          <strong>
                            {stockByItem[item.id] ?? "Loading..."}
                          </strong>
                        </td>

                        <td>
                          <span
                            className={
                              item.isActive
                                ? "active-badge"
                                : "inactive-badge"
                            }
                          >
                            {item.isActive ? "Active" : "Discontinued"}
                          </span>
                        </td>

                        <td>
                          <button
                            className="edit-button"
                            onClick={() => editItem(item)}
                          >
                            Edit
                          </button>

                          {item.isActive && (
                            <button
                              className="danger-button"
                              onClick={() =>
                                void discontinueItem(item.id)
                              }
                            >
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
          </>
        ) : activePage === "Purchase Orders" ? (
          <section className="content-card">
            <div className="card-heading">
              <div>
                <h2>Purchase Orders</h2>
                <p>
                  View supplier orders and track received quantities.
                </p>
              </div>
              <button
                className="secondary-button"
                onClick={() => void loadPurchaseOrders()}
              >
                Refresh
              </button>
            </div>

            {poLoading && <p>Loading purchase orders...</p>}
            {poError && <p className="error-message">{poError}</p>}

            {!poLoading && purchaseOrders.length === 0 && !poError && (
              <p>No purchase orders found.</p>
            )}

            <div className="table-container">
              <table className="inventory-table">
                <thead>
                  <tr>
                    <th>ORDER NUMBER</th>
                    <th>SUPPLIER</th>
                    <th>ITEMS / RECEIVED</th>
                    <th>STATUS</th>
                    <th>ACTION</th>
                  </tr>
                </thead>

                <tbody>
                  {purchaseOrders.map((order) => (
                    <tr key={order.id}>
                      <td>
                        <strong>{order.orderNumber}</strong>
                      </td>
                      <td>
                        {order.supplier?.name || "Unknown supplier"}
                      </td>
                      <td>
                        {order.items.map((item) => (
                          <div key={item.id}>
                            {item.item?.itemName || "Item"}:{" "}
                            {item.receivedQuantity}/{item.orderedQuantity}
                          </div>
                        ))}
                      </td>
                      <td>
                        <span className="active-badge">
                          {(order.status ?? "UNKNOWN").replaceAll("_", " ")}
                        </span>
                      </td>
                      <td>
                        <button
                          className="edit-button"
                          disabled={
                            !order.items.some(
                              (item) =>
                                Number(item.orderedQuantity) >
                                Number(item.receivedQuantity),
                            )
                          }
                          onClick={() => {
                            setSelectedPOId(order.id);

                            const pendingItem = order.items.find(
                              (item) =>
                                Number(item.orderedQuantity) >
                                Number(item.receivedQuantity),
                            );

                            setSelectedReceiptItemId(
                              pendingItem?.itemId || "",
                            );
                            setPoError("");
                            setReceiptMessage("");
                            setActivePage("Receiving");
                          }}
                        >
                          Receive Stock
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : activePage === "Receiving" ? (
          <section className="content-card">
            <div className="card-heading">
              <div>
                <h2>Receive Stock</h2>
                <p>
                  Record a delivery against an existing purchase order.
                </p>
              </div>
              <button
                className="secondary-button"
                onClick={() => void loadPurchaseOrders()}
              >
                Refresh Orders
              </button>
            </div>

            {poError && <p className="error-message">{poError}</p>}
            {receiptMessage && (
              <p className="success-message">{receiptMessage}</p>
            )}

            <form onSubmit={submitReceipt}>
              <div className="form-grid">
                <label className="form-field">
                  Purchase Order *
                  <select
                    value={selectedPOId}
                    required
                    onChange={(event) => {
                      const id = event.target.value;
                      setSelectedPOId(id);

                      const order = purchaseOrders.find(
                        (po) => po.id === id,
                      );

                      const pendingItem = order?.items.find(
                        (item) =>
                          Number(item.orderedQuantity) >
                          Number(item.receivedQuantity),
                      );

                      setSelectedReceiptItemId(
                        pendingItem?.itemId || "",
                      );
                    }}
                  >
                    <option value="">Select purchase order</option>
                    {purchaseOrders
                      .filter((order) =>
                        order.items.some(
                          (item) =>
                            Number(item.orderedQuantity) >
                            Number(item.receivedQuantity),
                        ),
                      )
                      .map((order) => (
                        <option key={order.id} value={order.id}>
                          {order.orderNumber} - {order.supplier?.name}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="form-field">
                  Item *
                  <select
                    value={selectedReceiptItemId}
                    required
                    onChange={(event) =>
                      setSelectedReceiptItemId(event.target.value)
                    }
                  >
                    <option value="">Select item</option>
                    {purchaseOrders
                      .find((order) => order.id === selectedPOId)
                      ?.items.filter(
                        (item) =>
                          Number(item.orderedQuantity) >
                          Number(item.receivedQuantity),
                      )
                      .map((item) => (
                        <option key={item.id} value={item.itemId}>
                          {item.item?.itemName || "Item"} — Remaining:{" "}
                          {Number(item.orderedQuantity) -
                            Number(item.receivedQuantity)}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="form-field">
                  Receiving Location *
                  <select
                    value={receiptLocationId}
                    required
                    onChange={(event) =>
                      setReceiptLocationId(event.target.value)
                    }
                  >
                    {receivingLocations.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="form-field">
                  Received Quantity *
                  <input
                    type="number"
                    min="0.001"
                    step="0.001"
                    required
                    value={receiptQuantity}
                    onChange={(event) =>
                      setReceiptQuantity(event.target.value)
                    }
                    placeholder="Enter quantity"
                  />
                </label>

                <label className="form-field">
                  Batch Number
                  <input
                    value={receiptBatchNumber}
                    onChange={(event) =>
                      setReceiptBatchNumber(event.target.value)
                    }
                    placeholder="Enter batch number"
                  />
                </label>

                <label className="form-field">
                  Expiry Date
                  <input
                    type="date"
                    value={receiptExpiryDate}
                    onChange={(event) =>
                      setReceiptExpiryDate(event.target.value)
                    }
                  />
                </label>

                <label className="form-field">
                  Unit Cost
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={receiptUnitCost}
                    onChange={(event) =>
                      setReceiptUnitCost(event.target.value)
                    }
                    placeholder="Enter unit cost"
                  />
                </label>
              </div>

              {selectedPOId && selectedReceiptItemId && (() => {
                const order = purchaseOrders.find(
                  (po) => po.id === selectedPOId,
                );

                const item = order?.items.find(
                  (entry) => entry.itemId === selectedReceiptItemId,
                );

                if (!item) return null;

                const remaining =
                  Number(item.orderedQuantity) -
                  Number(item.receivedQuantity);

                return (
                  <p className="page-description">
                    Ordered: {item.orderedQuantity} | Already received:{" "}
                    {item.receivedQuantity} | Remaining: {remaining}
                  </p>
                );
              })()}

              <div className="form-actions">
                <button type="submit" className="primary-button">
                  Confirm Stock Receipt
                </button>

                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setSelectedPOId("");
                    setSelectedReceiptItemId("");
                    setReceiptQuantity("");
                    setReceiptBatchNumber("");
                    setReceiptExpiryDate("");
                    setReceiptUnitCost("");
                    setReceiptMessage("");
                    setPoError("");
                  }}
                >
                  Reset
                </button>
              </div>
            </form>
          </section>
        ) : activePage === "Transfers" ? (
          <>
            <section className="content-card">
              <div className="card-heading">
                <div>
                  <h2>Create Stock Transfer</h2>
                  <p>
                    Move inventory between pharmacy stores and warehouse
                    locations.
                  </p>
                </div>
                <button
                  className="secondary-button"
                  onClick={() => void loadTransfers()}
                >
                  Refresh Transfers
                </button>
              </div>

              {transferError && (
                <p className="error-message">{transferError}</p>
              )}

              {transferMessage && (
                <p className="success-message">{transferMessage}</p>
              )}

              <form onSubmit={createTransfer}>
                <div className="form-grid">
                  <label className="form-field">
                    Source Location *
                    <select
                      value={sourceLocationId}
                      required
                      onChange={(event) =>
                        setSourceLocationId(event.target.value)
                      }
                    >
                      {receivingLocations.map((location) => (
                        <option key={location.id} value={location.id}>
                          {location.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="form-field">
                    Destination Location *
                    <select
                      value={destinationLocationId}
                      required
                      onChange={(event) =>
                        setDestinationLocationId(event.target.value)
                      }
                    >
                      {receivingLocations.map((location) => (
                        <option key={location.id} value={location.id}>
                          {location.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="form-field">
                    Item *
                    <select
                      value={transferItemId}
                      required
                      onChange={(event) =>
                        setTransferItemId(event.target.value)
                      }
                    >
                      <option value="">Select inventory item</option>
                      {items
                        .filter((item) => item.isActive)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.itemName}
                          </option>
                        ))}
                    </select>
                  </label>

                  <label className="form-field">
                    Transfer Quantity *
                    <input
                      type="number"
                      min="0.001"
                      step="0.001"
                      required
                      value={transferQuantity}
                      onChange={(event) =>
                        setTransferQuantity(event.target.value)
                      }
                      placeholder="Enter quantity"
                    />
                  </label>
                </div>

                <div className="form-actions">
                  <button type="submit" className="primary-button">
                    Create Transfer
                  </button>

                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => {
                      setTransferItemId("");
                      setTransferQuantity("");
                      setTransferError("");
                      setTransferMessage("");
                    }}
                  >
                    Reset
                  </button>
                </div>
              </form>
            </section>

            <section className="content-card">
              <div className="card-heading">
                <div>
                  <h2>Transfer Records</h2>
                  <p>
                    Dispatch stock from the source and confirm receipt at the
                    destination.
                  </p>
                </div>
              </div>

              {transferLoading && <p>Loading transfers...</p>}

              {transferError && (
                <p className="error-message">{transferError}</p>
              )}

              {!transferLoading && transfers.length === 0 && (
                <p>No draft or in-transit transfers found.</p>
              )}

              <div className="table-container">
                <table className="inventory-table">
                  <thead>
                    <tr>
                      <th>TRANSFER ID</th>
                      <th>ITEM</th>
                      <th>QUANTITY</th>
                      <th>FROM</th>
                      <th>TO</th>
                      <th>STATUS</th>
                      <th>ACTION</th>
                    </tr>
                  </thead>

                  <tbody>
                    {transfers.map((transfer) => (
                      <tr key={transfer.id}>
                        <td>
                          <strong>{transfer.id.slice(0, 8)}</strong>
                        </td>

                        <td>
                          {transfer.lines?.map((line) => (
                            <div key={line.id}>
                              {line.item?.itemName ||
                                items.find(
                                  (item) => item.id === line.itemId,
                                )?.itemName ||
                                "Inventory item"}
                            </div>
                          ))}
                        </td>

                        <td>
                          {transfer.lines?.map((line) => (
                            <div key={line.id}>{line.quantity}</div>
                          ))}
                        </td>

                        <td>
                          {getLocationName(transfer.sourceLocationId)}
                        </td>

                        <td>
                          {getLocationName(transfer.destinationLocationId)}
                        </td>

                        <td>
                          <span className="active-badge">
                            {(transfer.status ?? "UNKNOWN").replaceAll("_", " ")}
                          </span>
                        </td>

                        <td>
                          {transfer.status === "DRAFT" && (
                            <button
                              className="edit-button"
                              onClick={() =>
                                void performTransferAction(
                                  transfer.id,
                                  "dispatch",
                                )
                              }
                            >
                              Dispatch
                            </button>
                          )}

                          {transfer.status === "DISPATCHED" && (
                            <button
                              className="primary-button"
                              onClick={() =>
                                void performTransferAction(
                                  transfer.id,
                                  "receive",
                                )
                              }
                            >
                              Receive
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : activePage === "Expiry Management" ? (
          <section className="content-card">
            <div className="card-heading">
              <div>
                <h2>Expiry Management</h2>
                <p>
                  Monitor batch-wise expiry dates and available quantities.
                </p>
              </div>

              <button
                className="secondary-button"
                onClick={() => void loadExpiryBatches()}
                disabled={expiryLoading}
              >
                {expiryLoading ? "Refreshing..." : "Refresh"}
              </button>
            </div>

            {expiryError && (
              <p className="error-message">{expiryError}</p>
            )}

            {expiryLoading && <p>Loading expiry information...</p>}

            {!expiryLoading && !expiryError && (
              <>
                <div className="stats-grid">
                  <div className="stat-card">
                    <p className="stat-label">Tracked Batches</p>
                    <h2 className="stat-value">
                      {expiryBatches.length}
                    </h2>
                    <span>Recorded batch entries</span>
                  </div>

                  <div className="stat-card">
                    <p className="stat-label">Expiring Within 60 Days</p>
                    <h2 className="stat-value">
                      {expiringSoonCount}
                    </h2>
                    <span>Batch entries requiring attention</span>
                  </div>

                  <div className="stat-card">
                    <p className="stat-label">Expired Batches</p>
                    <h2 className="stat-value">
                      {expiredCount}
                    </h2>
                    <span>Past expiry date</span>
                  </div>
                </div>

                <div className="table-container">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <th>ITEM</th>
                        <th>BATCH NUMBER</th>
                        <th>LOCATION</th>
                        <th>EXPIRY DATE</th>
                        <th>QUANTITY</th>
                        <th>STATUS</th>
                      </tr>
                    </thead>

                    <tbody>
                      {expiryBatches.map((batch) => {
                        const expiry = new Date(
                          `${batch.expiryDate}T00:00:00`,
                        );

                        const days = Math.ceil(
                          (expiry.getTime() - today.getTime()) /
                            (1000 * 60 * 60 * 24),
                        );

                        const expired = days < 0;
                        const expiringSoon = days >= 0 && days <= 60;

                        return (
                          <tr
                            key={[
                              batch.itemId,
                              batch.locationId,
                              batch.batchNumber,
                              batch.expiryDate,
                            ].join("-")}
                          >
                            <td>
                              <strong>{batch.itemName}</strong>
                            </td>

                            <td>{batch.batchNumber}</td>

                            <td>{batch.locationName}</td>

                            <td>{batch.expiryDate}</td>

                            <td>{batch.quantity}</td>

                            <td>
                              <span
                                className={
                                  expired
                                    ? "inactive-badge"
                                    : expiringSoon
                                      ? "danger-button"
                                      : "active-badge"
                                }
                              >
                                {expired
                                  ? "Expired"
                                  : expiringSoon
                                    ? "Expiring Soon"
                                    : "Good"}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  {expiryBatches.length === 0 && (
                    <p>
                      No batch expiry records found. Record batch numbers
                      and expiry dates during stock receiving.
                    </p>
                  )}
                </div>

                <p className="page-description">
                  Note: Expiry quantities are calculated from movements
                  containing batch and expiry information. Transfers without
                  batch details may not be reflected correctly in this
                  report.
                </p>
              </>
            )}
          </section>
        ) : activePage === "Stock Counts" ? (
          <section className="stock-count-page">
            {/* Header */}
            <div className="stock-count-header">
              <div>
                <span className="stock-count-eyebrow">
                  INVENTORY CONTROL
                </span>
                <h2>Stock Counts</h2>
                <p>
                  Track physical inventory and identify stock differences
                  across pharmacy locations.
                </p>
              </div>
              <div className="stock-count-header-icon">▤</div>
            </div>

            {/* Summary Cards */}
            <div className="stock-count-summary">
              <div className="stock-summary-card">
                <div className="stock-summary-icon">▤</div>
                <div>
                  <p>Total Counts</p>
                  <h3>{stockCounts.length}</h3>
                </div>
              </div>

              <div className="stock-summary-card">
                <div className="stock-summary-icon completed">✓</div>
                <div>
                  <p>Completed</p>
                  <h3>
                    {stockCounts.filter(
                      (count) => count.status === "COMPLETED",
                    ).length}
                  </h3>
                </div>
              </div>

              <div className="stock-summary-card">
                <div className="stock-summary-icon pending">◷</div>
                <div>
                  <p>Pending</p>
                  <h3>
                    {stockCounts.filter(
                      (count) => count.status === "DRAFT",
                    ).length}
                  </h3>
                </div>
              </div>
            </div>

            {stockCountError && (
              <p className="error-message">{stockCountError}</p>
            )}

            {stockCountMessage && (
              <p className="success-message">{stockCountMessage}</p>
            )}

            {/* Create Stock Count */}
            <div className="stock-create-card">
              <div>
                <span className="stock-count-eyebrow">NEW SESSION</span>
                <h3>Create Stock Count</h3>
                <p>
                  Select a pharmacy location to begin physical stock
                  verification.
                </p>
              </div>

              <form
                onSubmit={createStockCount}
                className="stock-create-form"
              >
                <label>
                  Select Location
                  <select
                    value={stockCountLocationId}
                    onChange={(event) =>
                      setStockCountLocationId(event.target.value)
                    }
                  >
                    {receivingLocations.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.name}
                      </option>
                    ))}
                  </select>
                </label>

                <button type="submit" disabled={stockCountLoading}>
                  {stockCountLoading
                    ? "Creating..."
                    : "+ Create Stock Count"}
                </button>
              </form>
            </div>

            {/* History */}
            <div className="stock-history-card">
              <div className="stock-section-heading">
                <div>
                  <h3>Stock Count History</h3>
                  <p>
                    Review previous and ongoing stock verification sessions.
                  </p>
                </div>

                <span className="stock-record-count">
                  {stockCounts.length} Records
                </span>
              </div>

              {stockCountLoading && <p>Loading stock counts...</p>}

              {!stockCountLoading && stockCounts.length === 0 ? (
                <div className="stock-empty-state">
                  <span>▤</span>
                  <h3>No stock counts yet</h3>
                  <p>
                    Create your first stock count session to get started.
                  </p>
                </div>
              ) : (
                <div className="table-wrapper">
                  <table className="stock-modern-table">
                    <thead>
                      <tr>
                        <th>LOCATION</th>
                        <th>STATUS</th>
                        <th>CREATED DATE</th>
                        <th>ACTION</th>
                      </tr>
                    </thead>

                    <tbody>
                      {stockCounts.map((count) => (
                        <tr key={count.id}>
                          <td>
                            <div className="stock-location-cell">
                              <span className="stock-location-icon">⌂</span>
                              {getLocationName(count.locationId)}
                            </div>
                          </td>

                          <td>
                            <span
                              className={
                                count.status === "COMPLETED"
                                  ? "stock-status completed"
                                  : "stock-status pending"
                              }
                            >
                              {count.status === "COMPLETED"
                                ? "Completed"
                                : "In Progress"}
                            </span>
                          </td>

                          <td>
                            {new Date(
                              count.createdAt,
                            ).toLocaleDateString()}
                          </td>

                          <td>
                            <button
                              type="button"
                              className="stock-view-button"
                              onClick={() =>
                                void loadStockCount(count.id)
                              }
                            >
                              {count.status === "DRAFT"
                                ? "Continue →"
                                : "View Details →"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Physical Stock Verification */}
            {activeStockCount && (
              <div className="stock-details-card">
                <div className="stock-section-heading">
                  <div>
                    <span className="stock-count-eyebrow">
                      SESSION DETAILS
                    </span>
                    <h3>Physical Stock Verification</h3>
                    <p>
                      Compare system quantities with physically counted
                      quantities.
                    </p>
                  </div>

                  <span
                    className={
                      activeStockCount.status === "COMPLETED"
                        ? "stock-status completed"
                        : "stock-status pending"
                    }
                  >
                    {activeStockCount.status === "COMPLETED"
                      ? "Completed"
                      : "In Progress"}
                  </span>
                </div>

                <div className="table-wrapper">
                  <table className="stock-modern-table">
                    <thead>
                      <tr>
                        <th>PRODUCT</th>
                        <th>SYSTEM STOCK</th>
                        <th>PHYSICAL COUNT</th>
                        <th>VARIANCE</th>
                        <th>ACTION</th>
                      </tr>
                    </thead>

                    <tbody>
                      {(activeStockCount.lines ?? []).map((line) => (
                        <tr key={line.id}>
                          <td>
                            <strong>
                              {line.item?.itemName ?? line.itemId}
                            </strong>
                          </td>

                          <td>{line.systemQuantity}</td>

                          <td>
                            <input
                              className="stock-quantity-input"
                              type="number"
                              min="0"
                              step="0.001"
                              disabled={
                                activeStockCount.status === "COMPLETED"
                              }
                              value={
                                countedQuantities[line.id] ??
                                (line.countedQuantity !== null &&
                                line.countedQuantity !== undefined &&
                                line.countedQuantity.trim() !== ""
                                  ? line.countedQuantity
                                  : line.variance !== null
                                    ? String(
                                        Number(line.systemQuantity) +
                                          Number(line.variance),
                                      )
                                    : "")
                              }
                              onChange={(event) =>
                                setCountedQuantities((previous) => ({
                                  ...previous,
                                  [line.id]: event.target.value,
                                }))
                              }
                            />
                          </td>

                          <td>
                            <span className="stock-variance">
                              {line.variance ?? "-"}
                            </span>
                          </td>

                          <td>
                            {activeStockCount.status === "DRAFT" && (
                              <button
                                type="button"
                                className="stock-save-button"
                                onClick={() =>
                                  void saveStockCountLine(line.id)
                                }
                              >
                                Save
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {activeStockCount.status === "DRAFT" && (
                  <div className="stock-complete-area">
                    <button
                      type="button"
                      className="stock-complete-button"
                      onClick={() => void completeStockCount()}
                    >
                      ✓ Complete Stock Count
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        ) : null}
      </main>
    </div>
  );
}

export default App;
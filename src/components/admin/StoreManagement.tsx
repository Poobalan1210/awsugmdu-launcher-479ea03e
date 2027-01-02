import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Plus, Edit, Trash2, Loader2, Upload, ChevronDown, ChevronUp, Truck, MapPin, Gift } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { LoadFailed } from '@/components/common/LoadFailed';
import { getStoreItems, createStoreItem, updateStoreItem, deleteStoreItem, getOrders, assignCodeToOrder, updateOrderStatus, fulfillmentOf, SHIPPING_WINDOW, type FulfillmentMethod, type StoreItem, type Order } from '@/lib/store';
import { uploadFileToS3 } from '@/lib/s3Upload';
import { getMembers } from '@/lib/userProfile';
import { confirmAction } from '@/lib/confirm';

type FulfillmentFilter = 'all' | FulfillmentMethod;

/** Ship or collect, for a physical order, and whether it is a prize. */
function FulfillmentBadge({ order }: { order: Order }) {
  const method = fulfillmentOf(order);
  if (!method) return null;
  return (
    <>
      {order.prizeCode && (
        <Badge className="gap-1 border-transparent bg-orange-500 text-white hover:bg-orange-500">
          <Gift className="h-3 w-3" aria-hidden="true" />
          Prize
        </Badge>
      )}
      {method === 'pickup' ? (
        <Badge variant="outline" className="gap-1 border-sky-500/50 text-sky-700 dark:text-sky-400">
          <MapPin className="h-3 w-3" aria-hidden="true" />
          Collect at event
        </Badge>
      ) : (
        <Badge variant="outline" className="gap-1 border-amber-500/50 text-amber-700 dark:text-amber-400">
          <Truck className="h-3 w-3" aria-hidden="true" />
          Ship
        </Badge>
      )}
    </>
  );
}

/** What an order cost: points, or a Kiro University prize coupon. */
function OrderCost({ order }: { order: Order }) {
  return order.prizeCode ? (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">Prize coupon:</span>
      <code className="text-xs bg-muted px-2 py-1 rounded">{order.prizeCode}</code>
    </div>
  ) : (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">Points:</span>
      <span className="font-semibold">{order.points}</span>
    </div>
  );
}

/** How a physical order reaches the member, and how to reach them. */
function OrderDelivery({ order }: { order: Order }) {
  const method = fulfillmentOf(order);
  if (!method) return null;
  const a = order.shippingAddress || {};
  const place = [a.city, a.state].filter(Boolean).join(', ');
  return (
    <div className="text-sm pt-2 border-t space-y-1">
      <p className="font-semibold">
        {method === 'pickup' ? 'Collect at our next in-person event' : `Ship to (ships in ${SHIPPING_WINDOW})`}
      </p>
      <p className="text-muted-foreground text-xs">
        {a.name && <>{a.name}<br /></>}
        {method === 'ship' && a.address && <>{a.address}<br /></>}
        {method === 'ship' && (place || a.zipCode) && <>{place} {a.zipCode}<br /></>}
        {a.phone
          ? <>Mobile: <a href={`tel:${a.phone}`} className="underline underline-offset-2">{a.phone}</a></>
          : <span className="text-amber-600 dark:text-amber-400">No mobile number given</span>}
      </p>
      {order.customerNotes && (
        <p className="text-xs">
          <span className="font-medium">Member&apos;s note:</span> {order.customerNotes}
        </p>
      )}
    </div>
  );
}

export default function StoreManagement() {
  const queryClient = useQueryClient();
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [items, setItems] = useState<StoreItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [userDetails, setUserDetails] = useState<Record<string, { name: string; email: string }>>({});
  const [loading, setLoading] = useState(true);
  // Opens on the orders when any are waiting. Decided once, on the first load.
  const [tab, setTab] = useState<string | null>(null);
  const [showItemDialog, setShowItemDialog] = useState(false);
  const [showOrderDialog, setShowOrderDialog] = useState(false);
  const [editingItem, setEditingItem] = useState<StoreItem | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadingEmailImage, setUploadingEmailImage] = useState(false);
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());
  const [fulfillmentFilter, setFulfillmentFilter] = useState<FulfillmentFilter>('all');

  const [itemForm, setItemForm] = useState({
    name: '',
    description: '',
    points: 0,
    image: '',
    itemType: 'physical' as 'physical' | 'virtual',
    category: 'general',
    inStock: true,
    quantity: 0,
    availableCodes: [] as string[],
    emailSubject: '',
    emailMessage: '',
    emailImageUrl: '',
  });

  const [codeInput, setCodeInput] = useState('');
  const [orderCode, setOrderCode] = useState('');
  const [adminNotes, setAdminNotes] = useState('');

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      // Separately, so one failing (orders need an organiser's sign-in) does
      // not leave the other tab empty too.
      const [itemsResult, ordersResult] = await Promise.allSettled([
        getStoreItems(),
        getOrders()
      ]);
      if (itemsResult.status === 'fulfilled') setItems(itemsResult.value);
      else toast.error('Failed to load store items');
      setOrdersFailed(ordersResult.status === 'rejected');
      if (ordersResult.status === 'rejected') {
        toast.error(ordersResult.reason instanceof Error ? ordersResult.reason.message : 'Failed to load orders');
        return;
      }
      const ordersData = ordersResult.value;
      setOrders(ordersData);
      setTab((current) => current ?? (ordersData.some(o => o.status === 'pending' || o.status === 'processing') ? 'orders' : 'items'));
      queryClient.setQueryData(['admin-store-orders'], ordersData); // the count on the Store tab
      
      // Fetch user details for all orders
      const uniqueUserIds = [...new Set(ordersData.map(o => o.userId))];
      const userDetailsMap: Record<string, { name: string; email: string }> = Object.fromEntries(
        uniqueUserIds.map((id) => [id, { name: 'Unknown User', email: '' }]),
      );
      // The orders are still worth showing if the names can't be loaded.
      const members = await getMembers(uniqueUserIds).catch((error) => {
        console.error('Failed to fetch the buyers:', error);
        return [];
      });
      for (const { id, name, email } of members) userDetailsMap[id] = { name: name || 'Unknown User', email: email || '' };

      setUserDetails(userDetailsMap);
    } catch (error) {
      console.error('Failed to load data:', error);
      toast.error('Failed to load store data');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateItem = () => {
    setEditingItem(null);
    setItemForm({
      name: '',
      description: '',
      points: 0,
      image: '',
      itemType: 'physical',
      category: 'general',
      inStock: true,
      quantity: 0,
      availableCodes: [],
      emailSubject: '',
      emailMessage: '',
      emailImageUrl: '',
    });
    setShowItemDialog(true);
  };

  const handleEditItem = (item: StoreItem) => {
    setEditingItem(item);
    setItemForm({
      name: item.name,
      description: item.description,
      points: item.points,
      image: item.image,
      itemType: item.itemType,
      category: item.category || 'general',
      inStock: item.inStock,
      quantity: item.quantity || 0,
      availableCodes: item.availableCodes || [],
      emailSubject: item.emailSubject || '',
      emailMessage: item.emailMessage || '',
      emailImageUrl: item.emailImageUrl || '',
    });
    setShowItemDialog(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingImage(true);
      const url = await uploadFileToS3(file, 'meetup-posters');
      setItemForm({ ...itemForm, image: url });
      toast.success('Image uploaded');
    } catch (error: any) {
      toast.error(error.message || 'Failed to upload image');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleEmailImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingEmailImage(true);
      const url = await uploadFileToS3(file, 'store-email-images');
      setItemForm((prev) => ({ ...prev, emailImageUrl: url }));
      toast.success('Email image uploaded');
    } catch (error: any) {
      toast.error(error.message || 'Failed to upload image');
    } finally {
      setUploadingEmailImage(false);
    }
  };

  const handleSaveItem = async () => {
    try {
      setSaving(true);
      if (editingItem) {
        // Only what was edited. Saving the whole form wrote back the stock and
        // codes as they were when the dialog opened, undoing any redemption
        // made in the meantime. And when the item loaded without its codes,
        // saving them would have emptied the code pool.
        const before = {
          ...itemForm,
          ...editingItem,
          category: editingItem.category || 'general',
          quantity: editingItem.quantity || 0,
          availableCodes: editingItem.availableCodes || [],
          emailSubject: editingItem.emailSubject || '',
          emailMessage: editingItem.emailMessage || '',
          emailImageUrl: editingItem.emailImageUrl || '',
        };
        const changes: Partial<StoreItem> = {};
        for (const key of Object.keys(itemForm) as (keyof typeof itemForm)[]) {
          if (JSON.stringify(itemForm[key]) !== JSON.stringify(before[key])) {
            (changes as Record<string, unknown>)[key] = itemForm[key];
          }
        }
        if (!Array.isArray(editingItem.availableCodes) && changes.availableCodes) {
          toast.error('The codes for this item did not load, so they were not saved. Reload the page and try again.');
          delete changes.availableCodes;
        }
        if (Object.keys(changes).length === 0) {
          toast.message('Nothing to save');
          setShowItemDialog(false);
          return;
        }
        await updateStoreItem(editingItem.id, changes);
        toast.success('Item updated successfully');
      } else {
        await createStoreItem(itemForm);
        toast.success('Item created successfully');
      }
      setShowItemDialog(false);
      loadData();
    } catch (error: any) {
      toast.error(error.message || 'Failed to save item');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (id: string) => {
    if (!await confirmAction({ title: 'Delete this item?', description: "This can't be undone.", confirmLabel: 'Delete', destructive: true })) return;
    
    try {
      await deleteStoreItem(id);
      toast.success('Item deleted successfully');
      loadData();
    } catch (error: any) {
      toast.error(error.message || 'Failed to delete item');
    }
  };

  const handleAddCode = () => {
    if (!codeInput.trim()) return;
    setItemForm({
      ...itemForm,
      availableCodes: [...itemForm.availableCodes, codeInput.trim()],
      inStock: true,
    });
    setCodeInput('');
  };

  const handleRemoveCode = (index: number) => {
    const newCodes = itemForm.availableCodes.filter((_, i) => i !== index);
    setItemForm({
      ...itemForm,
      availableCodes: newCodes,
      inStock: newCodes.length > 0 || itemForm.itemType === 'physical',
    });
  };

  const handleViewOrder = (order: Order) => {
    setSelectedOrder(order);
    setOrderCode('');
    setAdminNotes(order.adminNotes || '');
    setShowOrderDialog(true);
  };

  const handleAssignCode = async () => {
    if (!selectedOrder || !orderCode.trim()) return;

    try {
      setSaving(true);
      await assignCodeToOrder(selectedOrder.id, orderCode.trim());
      toast.success('Code assigned and email sent');
      setShowOrderDialog(false);
      loadData();
    } catch (error: any) {
      toast.error(error.message || 'Failed to assign code');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateOrderStatus = async (status: Order['status']) => {
    if (!selectedOrder) return;

    try {
      setSaving(true);
      await updateOrderStatus(selectedOrder.id, status, adminNotes);
      toast.success('Order status updated');
      setShowOrderDialog(false);
      loadData();
    } catch (error: any) {
      toast.error(error.message || 'Failed to update order');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelOrder = async (order: Order) => {
    const who = userDetails[order.userId]?.name || 'The member';
    const points = order.prizeCode ? 'It is a prize, so no points are returned and its coupon stays used.' : `${who} gets ${order.points} points back.`;
    const stock = order.itemType === 'physical' ? ' The item goes back into stock.' : '';
    if (!await confirmAction({
      title: `Cancel this ${order.itemName.trim()} order?`,
      description: `${points}${stock} No email is sent, and this can't be undone.`,
      confirmLabel: 'Cancel order',
      cancelLabel: 'Keep order',
      destructive: true,
    })) return;
    setCancelling(order.id);
    try {
      const { refundedPoints } = await updateOrderStatus(order.id, 'cancelled');
      toast.success(refundedPoints ? `Order cancelled, ${refundedPoints} points returned` : 'Order cancelled');
      loadData();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to cancel the order');
    } finally {
      setCancelling(null);
    }
  };

  const allPendingOrders = orders.filter(o => o.status === 'pending' || o.status === 'processing');
  const pendingToShip = allPendingOrders.filter(o => fulfillmentOf(o) === 'ship').length;
  const pendingToCollect = allPendingOrders.filter(o => fulfillmentOf(o) === 'pickup').length;
  const matchesFulfillment = (o: Order) =>
    fulfillmentFilter === 'all' || fulfillmentOf(o) === fulfillmentFilter;

  const pendingOrders = allPendingOrders
    .filter(matchesFulfillment)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const completedOrders = orders
    .filter(o => o.status === 'completed')
    .filter(matchesFulfillment)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const otherOrders = orders
    .filter(o => o.status !== 'pending' && o.status !== 'completed' && o.status !== 'processing')
    .filter(matchesFulfillment)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return (
    <div className="space-y-6">
      <Tabs value={tab ?? 'items'} onValueChange={setTab} className="w-full">
        <TabsList>
          <TabsTrigger value="items">Store Items</TabsTrigger>
          <TabsTrigger value="orders">
            Orders {allPendingOrders.length > 0 && <Badge className="ml-2">{allPendingOrders.length}</Badge>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="items" className="space-y-4">
          <div className="flex justify-between items-center gap-3">
            <div>
              <h3 className="text-lg font-semibold">Store Items</h3>
              <p className="text-sm text-muted-foreground">Manage store inventory and items</p>
            </div>
            <Button onClick={handleCreateItem}>
              <Plus className="h-4 w-4 mr-2" />
              Add Item
            </Button>
          </div>

          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin" />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {items.map((item) => (
                <Card key={item.id}>
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div className="w-16 h-16 flex items-center justify-center bg-gradient-to-br from-purple-500/5 to-blue-500/5 rounded overflow-hidden">
                        {item.image?.startsWith('http') ? (
                          <img 
                            src={item.image} 
                            alt={item.name}
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <span className="text-4xl">{item.image}</span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant="ghost" aria-label={`Edit ${item.name}`} onClick={() => handleEditItem(item)}>
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button size="sm" variant="ghost" aria-label={`Delete ${item.name}`} onClick={() => handleDeleteItem(item.id)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    <CardTitle className="text-base">{item.name}</CardTitle>
                    <CardDescription className="text-xs">{item.description}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">Points:</span>
                        <span className="font-semibold">{item.points}</span>
                      </div>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">Type:</span>
                        <Badge variant={item.itemType === 'virtual' ? 'default' : 'secondary'}>
                          {item.itemType}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">Stock:</span>
                        <Badge variant={item.inStock ? 'default' : 'destructive'}>
                          {item.inStock ? 'In Stock' : 'Out of Stock'}
                        </Badge>
                      </div>
                      {item.itemType === 'physical' && item.quantity !== undefined && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">Quantity:</span>
                          <span className="font-semibold">{item.quantity}</span>
                        </div>
                      )}
                      {item.itemType === 'virtual' && (
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">Codes:</span>
                          <span className="font-semibold">{item.availableCodes?.length || 0}</span>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="orders" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold">Pending Orders</h3>
              <p className="text-sm text-muted-foreground">
                Orders awaiting processing · {pendingToShip} to ship · {pendingToCollect} to collect at the event
              </p>
            </div>
            <Select value={fulfillmentFilter} onValueChange={(v) => setFulfillmentFilter(v as FulfillmentFilter)}>
              <SelectTrigger className="w-[13rem]" aria-label="Filter orders by delivery">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All orders</SelectItem>
                <SelectItem value="ship">To ship</SelectItem>
                <SelectItem value="pickup">Collect at event</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin" />
            </div>
          ) : ordersFailed && orders.length === 0 ? (
            <LoadFailed what="The orders" onRetry={loadData} />
          ) : pendingOrders.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                No pending orders
              </CardContent>
            </Card>
          ) : (
            <div className="max-h-[400px] overflow-y-auto space-y-2 pr-2">
              {pendingOrders.map((order) => {
                const isExpanded = expandedOrders.has(order.id);
                return (
                  <Card key={order.id}>
                    <div
                      className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                      onClick={() => {
                        setExpandedOrders(prev => {
                          const next = new Set(prev);
                          if (next.has(order.id)) next.delete(order.id);
                          else next.add(order.id);
                          return next;
                        });
                      }}
                    >
                      <div>
                        <p className="font-medium text-sm">{order.itemName}</p>
                        <p className="text-xs text-muted-foreground">
                          {userDetails[order.userId]?.name || 'Loading...'} · {new Date(order.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <FulfillmentBadge order={order} />
                        <Badge variant={order.status === 'processing' ? 'secondary' : 'default'}>
                          {order.status === 'processing' ? 'Processing' : order.itemType}
                        </Badge>
                        {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                      </div>
                    </div>
                    {isExpanded && (
                      <CardContent className="pt-0 pb-4">
                        <div className="space-y-2 text-sm border-t pt-3">
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Order ID:</span>
                            <span className="font-mono text-xs">#{order.id.slice(-8)}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">User ID:</span>
                            <span className="font-mono text-xs">{order.userId}</span>
                          </div>
                          {userDetails[order.userId]?.email && (
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Email:</span>
                              <span className="text-xs">{userDetails[order.userId].email}</span>
                            </div>
                          )}
                          <OrderCost order={order} />
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Type:</span>
                            <Badge variant="outline">{order.itemType}</Badge>
                          </div>
                          <OrderDelivery order={order} />
                          <Button className="w-full mt-2" onClick={(e) => { e.stopPropagation(); handleViewOrder(order); }}>
                            Process Order
                          </Button>
                          <Button
                            variant="outline"
                            className="w-full text-destructive hover:text-destructive"
                            disabled={cancelling === order.id}
                            onClick={() => handleCancelOrder(order)}
                          >
                            {cancelling === order.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Cancel order
                          </Button>
                        </div>
                      </CardContent>
                    )}
                  </Card>
                );
              })}
            </div>
          )}

          <div className="mt-8">
            <h3 className="text-lg font-semibold mb-4">Completed Orders</h3>
            {completedOrders.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center text-muted-foreground">
                  No completed orders
                </CardContent>
              </Card>
            ) : (
              <div className="max-h-[400px] overflow-y-auto space-y-2 pr-2">
                {completedOrders.map((order) => {
                  const isExpanded = expandedOrders.has(order.id);
                  return (
                    <Card key={order.id}>
                      <div
                        className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                        onClick={() => {
                          setExpandedOrders(prev => {
                            const next = new Set(prev);
                            if (next.has(order.id)) next.delete(order.id);
                            else next.add(order.id);
                            return next;
                          });
                        }}
                      >
                        <div>
                          <p className="font-medium text-sm">{order.itemName}</p>
                          <p className="text-xs text-muted-foreground">
                            {userDetails[order.userId]?.name || 'Unknown'} · {new Date(order.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <FulfillmentBadge order={order} />
                          <Badge variant="secondary">Completed</Badge>
                          {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                        </div>
                      </div>
                      {isExpanded && (
                        <CardContent className="pt-0 pb-4">
                          <div className="space-y-2 text-sm border-t pt-3">
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Order ID:</span>
                              <span className="font-mono text-xs">#{order.id.slice(-8)}</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">User ID:</span>
                              <span className="font-mono text-xs">{order.userId}</span>
                            </div>
                            {userDetails[order.userId]?.email && (
                              <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Email:</span>
                                <span className="text-xs">{userDetails[order.userId].email}</span>
                              </div>
                            )}
                            <OrderCost order={order} />
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Type:</span>
                              <Badge variant="outline">{order.itemType}</Badge>
                            </div>
                            {order.code && (
                              <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Code:</span>
                                <code className="text-xs bg-muted px-2 py-1 rounded">{order.code}</code>
                              </div>
                            )}
                            <OrderDelivery order={order} />
                            {order.adminNotes && (
                              <div className="text-sm pt-2 border-t">
                                <p className="font-semibold mb-1">Admin Notes:</p>
                                <p className="text-muted-foreground text-xs">{order.adminNotes}</p>
                              </div>
                            )}
                          </div>
                        </CardContent>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-8">
            <h3 className="text-lg font-semibold mb-4">Other Orders</h3>
            <p className="text-sm text-muted-foreground mb-4">Shipped, delivered, or cancelled orders</p>
            {otherOrders.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center text-muted-foreground">
                  No other orders
                </CardContent>
              </Card>
            ) : (
              <div className="max-h-[400px] overflow-y-auto space-y-2 pr-2">
                {otherOrders.map((order) => {
                  const isExpanded = expandedOrders.has(order.id);
                  return (
                    <Card key={order.id}>
                      <div
                        className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-muted/50 transition-colors"
                        onClick={() => {
                          setExpandedOrders(prev => {
                            const next = new Set(prev);
                            if (next.has(order.id)) next.delete(order.id);
                            else next.add(order.id);
                            return next;
                          });
                        }}
                      >
                        <div>
                          <p className="font-medium text-sm">{order.itemName}</p>
                          <p className="text-xs text-muted-foreground">
                            {userDetails[order.userId]?.name || 'Unknown'} · {new Date(order.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <FulfillmentBadge order={order} />
                          <Badge variant={order.status === 'cancelled' ? 'destructive' : 'secondary'} className="capitalize">
                            {order.status}
                          </Badge>
                          {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                        </div>
                      </div>
                      {isExpanded && (
                        <CardContent className="pt-0 pb-4">
                          <div className="space-y-2 text-sm border-t pt-3">
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Order ID:</span>
                              <span className="font-mono text-xs">#{order.id.slice(-8)}</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">User ID:</span>
                              <span className="font-mono text-xs">{order.userId}</span>
                            </div>
                            {userDetails[order.userId]?.email && (
                              <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Email:</span>
                                <span className="text-xs">{userDetails[order.userId].email}</span>
                              </div>
                            )}
                            <OrderCost order={order} />
                            <div className="flex items-center justify-between">
                              <span className="text-muted-foreground">Type:</span>
                              <Badge variant="outline">{order.itemType}</Badge>
                            </div>
                            {order.code && (
                              <div className="flex items-center justify-between">
                                <span className="text-muted-foreground">Code:</span>
                                <code className="text-xs bg-muted px-2 py-1 rounded">{order.code}</code>
                              </div>
                            )}
                            <OrderDelivery order={order} />
                            {order.adminNotes && (
                              <div className="text-sm pt-2 border-t">
                                <p className="font-semibold mb-1">Admin Notes:</p>
                                <p className="text-muted-foreground text-xs">{order.adminNotes}</p>
                              </div>
                            )}
                          </div>
                        </CardContent>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Item Dialog */}
      <Dialog open={showItemDialog} onOpenChange={setShowItemDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingItem ? 'Edit Item' : 'Create Item'}</DialogTitle>
            <DialogDescription>
              {editingItem ? 'Update store item details' : 'Add a new item to the store'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                value={itemForm.name}
                onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                placeholder="AWS Credits $25"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={itemForm.description}
                onChange={(e) => setItemForm({ ...itemForm, description: e.target.value })}
                placeholder="$25 AWS promotional credits"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="points">Points</Label>
                <Input
                  id="points"
                  type="number"
                  value={itemForm.points}
                  onChange={(e) => setItemForm({ ...itemForm, points: parseInt(e.target.value) || 0 })}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="image">Image</Label>
                <div className="flex gap-2">
                  <Input
                    id="image"
                    value={itemForm.image}
                    onChange={(e) => setItemForm({ ...itemForm, image: e.target.value })}
                    placeholder="💳 or https://..."
                    className="flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    disabled={uploadingImage}
                    onClick={() => document.getElementById('store-image-upload')?.click()}
                  >
                    {uploadingImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  </Button>
                  <input
                    id="store-image-upload"
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleImageUpload}
                  />
                </div>
                {itemForm.image?.startsWith('http') && (
                  <img src={itemForm.image} alt="Preview" className="w-16 h-16 object-cover rounded mt-1" />
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="itemType">Type</Label>
                <Select
                  value={itemForm.itemType}
                  onValueChange={(value: 'physical' | 'virtual') => setItemForm({ ...itemForm, itemType: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="virtual">Virtual (Code)</SelectItem>
                    <SelectItem value="physical">Physical (Shipping)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="category">Category</Label>
                <Input
                  id="category"
                  value={itemForm.category}
                  onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}
                />
              </div>
            </div>

            {itemForm.itemType === 'physical' && (
              <div className="grid gap-2">
                <Label htmlFor="quantity">Quantity</Label>
                <Input
                  id="quantity"
                  type="number"
                  min={0}
                  value={itemForm.quantity}
                  onChange={(e) => {
                    const qty = parseInt(e.target.value) || 0;
                    setItemForm({ ...itemForm, quantity: qty, inStock: qty > 0 });
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  Item will be marked as {itemForm.quantity > 0 ? '"In Stock"' : '"Out of Stock"'} based on quantity
                </p>
              </div>
            )}

            {itemForm.itemType === 'virtual' && (
              <div className="grid gap-2">
                <Label>Available Codes</Label>
                <div className="flex gap-2">
                  <Input
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder="Enter code"
                    onKeyPress={(e) => e.key === 'Enter' && handleAddCode()}
                  />
                  <Button type="button" onClick={handleAddCode}>Add</Button>
                </div>
                <div className="flex flex-wrap gap-2 mt-2">
                  {itemForm.availableCodes.map((code, index) => (
                    <Badge key={index} variant="secondary" className="gap-2">
                      {code}
                      <button onClick={() => handleRemoveCode(index)} className="ml-1">×</button>
                    </Badge>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {itemForm.availableCodes.length} code(s) available
                </p>
              </div>
            )}

            {itemForm.itemType === 'virtual' && (
              <div className="grid gap-4 border-t pt-4">
                <div>
                  <Label className="text-sm font-semibold">Custom Email (optional)</Label>
                  <p className="text-xs text-muted-foreground">
                    Customize the email sent with the code. Leave blank to use the default template.
                    Placeholders: <code>{'{{code}}'}</code>, <code>{'{{itemName}}'}</code>, <code>{'{{points}}'}</code>, <code>{'{{name}}'}</code>
                  </p>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="emailSubject">Email Subject</Label>
                  <Input
                    id="emailSubject"
                    value={itemForm.emailSubject}
                    onChange={(e) => setItemForm({ ...itemForm, emailSubject: e.target.value })}
                    placeholder="Your ACD Bangalore 25% off code"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="emailMessage">Email Message</Label>
                  <Textarea
                    id="emailMessage"
                    rows={6}
                    value={itemForm.emailMessage}
                    onChange={(e) => setItemForm({ ...itemForm, emailMessage: e.target.value })}
                    placeholder={"Hi {{name}},\n\nHere's your 25% off code for ACD Bangalore: {{code}}\n\nSee you there!"}
                  />
                  <p className="text-xs text-muted-foreground">
                    Basic HTML is allowed. If you don't include <code>{'{{code}}'}</code>, the code will be added automatically below your message.
                  </p>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="emailImageUrl">Image (optional)</Label>
                  <div className="flex gap-2">
                    <Input
                      id="emailImageUrl"
                      value={itemForm.emailImageUrl}
                      onChange={(e) => setItemForm({ ...itemForm, emailImageUrl: e.target.value })}
                      placeholder="Paste image URL or upload →"
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      disabled={uploadingEmailImage}
                      onClick={() => document.getElementById('email-image-upload')?.click()}
                    >
                      {uploadingEmailImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    </Button>
                    <input
                      id="email-image-upload"
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={handleEmailImageUpload}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Shown at the top of the email. Paste a URL or upload an image.
                  </p>
                  {itemForm.emailImageUrl?.startsWith('http') && (
                    <img src={itemForm.emailImageUrl} alt="Email preview" className="max-h-32 w-auto object-contain rounded mt-1" />
                  )}
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowItemDialog(false)}>Cancel</Button>
            <Button onClick={handleSaveItem} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              {editingItem ? 'Update' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Order Dialog */}
      <Dialog open={showOrderDialog} onOpenChange={setShowOrderDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Process Order</DialogTitle>
            <DialogDescription>
              Order #{selectedOrder?.id.slice(-8)} - {selectedOrder?.itemName}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {selectedOrder?.itemType === 'virtual' ? (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="code">Assign Code</Label>
                  <Input
                    id="code"
                    value={orderCode}
                    onChange={(e) => setOrderCode(e.target.value)}
                    placeholder="Enter code to send to user"
                  />
                  <p className="text-xs text-muted-foreground">
                    Code will be sent via email and order will be marked as completed
                  </p>
                </div>
              </>
            ) : (
              <>
                {selectedOrder && (
                  <div className="rounded bg-muted px-3 pb-3">
                    <OrderDelivery order={selectedOrder} />
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="notes">Admin Notes</Label>
                  <Textarea
                    id="notes"
                    value={adminNotes}
                    onChange={(e) => setAdminNotes(e.target.value)}
                    placeholder={selectedOrder?.fulfillmentMethod === 'pickup'
                      ? 'For example, collected at the November meetup'
                      : 'For example, the courier and tracking number'}
                  />
                  <p className="text-xs text-muted-foreground">
                    {selectedOrder?.fulfillmentMethod === 'pickup'
                      ? 'Mark it collected when the member picks it up. They get an email with your notes.'
                      : 'Mark it shipped once it is posted. The member gets an email with your notes, so add the tracking number.'}
                  </p>
                </div>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowOrderDialog(false)}>Cancel</Button>
            {selectedOrder?.itemType === 'virtual' ? (
              <Button onClick={handleAssignCode} disabled={saving || !orderCode.trim()}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Send Code
              </Button>
            ) : (
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => handleUpdateOrderStatus('processing')} disabled={saving}>
                  Mark Processing
                </Button>
                <Button onClick={() => handleUpdateOrderStatus('completed')} disabled={saving}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  {selectedOrder?.fulfillmentMethod === 'pickup' ? 'Mark Collected' : 'Mark Shipped'}
                </Button>
              </div>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

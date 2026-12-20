export type PaymentMethod = 'stars' | 'card';
export type DeliveryMode = 'auto' | 'manual';
export type AccessState = 'empty' | 'ready' | 'reserved' | 'sold';
export type OrderStatus = 'pending' | 'confirmed' | 'rejected' | 'cancelled';
export type DeliveryStage = 'awaiting_login' | 'delivered' | 'delivery_failed';
export type AccountType = 'new' | 'old';
export type AccessJobType = 'bind_request' | 'bind_confirm';
export type AccessJobStatus = 'pending' | 'processing' | 'done' | 'error';

export interface TelegramUser {
  telegramId: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  photoUrl: string | null;
  languageCode: string | null;
}

export interface MeResponse {
  user: TelegramUser;
  isAdmin: boolean;
  stats: {
    purchases: number;
    confirmedPurchases: number;
    pendingOrders: number;
    favorites: number;
  };
  startParam: string | null;
}

export interface Shop {
  shopName: string;
  welcomeText: string;
  reviewsEnabled: boolean;
  reviewChannel: string;
  reviewChannelUrl: string;
  sellerContactUrl: string | null;
  sellerContactSecondaryUrl: string | null;
  supportContactUrl: string | null;
}

export interface PurchasePreviews {
  card?: string;
  stars?: string;
}

export interface Product {
  id: number;
  title: string;
  description: string;
  extraInfo: string | null;
  imageUrl: string | null;
  priceRub: number | null;
  priceStars: number | null;
  paymentMethods: PaymentMethod[];
  stock: number;
  isAvailable: boolean;
  isPublished: boolean;
  isPublic: boolean;
  isDeleted: boolean;
  hasPremium: boolean;
  hasSpamBlock: boolean;
  accountType: AccountType;
  country: string;
  regYear: number;
  deliveryMode: DeliveryMode;
  viewsCount: number;
  salesCount: number;
  createdAt: string;
  purchasePreviews: PurchasePreviews;
}

export interface AccessJob {
  id: number;
  type: AccessJobType;
  status: AccessJobStatus;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProduct extends Product {
  cardNumber: string | null;
  loginPhone: string | null;
  manualAttachmentPath: string | null;
  manualAttachmentUrl: string | null;
  accessState: AccessState;
  createdBy: number;
  updatedAt: string;
  deletedAt: string | null;
  hasSession: boolean;
  accessJob: AccessJob | null;
}

export interface ProductSale {
  id: number;
  createdAt: string;
  confirmedAt: string | null;
  confirmedBy: number | null;
  priceRub: number | null;
  priceStars: number | null;
  paymentMethod: PaymentMethod;
  status: string;
  buyer: {
    telegramId: number;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
  };
}

export interface AdminProductDetail extends AdminProduct {
  sales: ProductSale[];
}

export interface BuyerOrder {
  id: number;
  productId: number;
  productTitle: string;
  productImageUrl: string | null;
  priceRub: number | null;
  priceStars: number | null;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  deliveryStage: DeliveryStage | null;
  deliveryMode: DeliveryMode;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  reviewLeft: boolean;
  reviewId: number | null;
  codeRequestsCount: number;
  remainingCodeRequests: number;
  canRequestCode: boolean;
  codeRequestPending: boolean;
  cooldownSeconds: number;
  canCancel: boolean;
  canReview: boolean;
  canWriteAdmin: boolean;
  contactUrl: string | null;
  messageText: string;
  loginPhone: string | null;
  lastCode: string | null;
  cloudPassword: string | null;
  deliveryDeadlineAt: string | null;
}

export interface AdminOrder {
  id: number;
  userId: number;
  buyer: {
    telegramId: number;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    photoUrl: string | null;
    createdAt: string;
  };
  productId: number;
  productTitle: string;
  productImageUrl: string | null;
  productCurrentTitle: string | null;
  productDeliveryMode: DeliveryMode;
  productAccessState: AccessState;
  productIsDeleted: boolean;
  deliveryMode: DeliveryMode;
  priceRub: number | null;
  priceStars: number | null;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  deliveryStage: DeliveryStage | null;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  confirmedBy: number | null;
  rejectedAt: string | null;
  rejectedBy: number | null;
  reviewLeft: boolean;
  reviewId: number | null;
  note: string | null;
  codeRequestsCount: number;
  codeRequestPending: boolean;
  deliveryDeadlineAt: string | null;
  hasSession: boolean;
  canConfirm: boolean;
  canReject: boolean;
  canResendNumber: boolean;
  canManualDeliver: boolean;
  lastCode: string | null;
  cloudPassword: string | null;
  writeBuyerUrl: string;
  messageText: string;
  contactUrl: string | null;
}

export interface ReviewDto {
  id: number;
  orderId: number;
  userId: number;
  productId: number;
  productTitle: string;
  isAnonymous: boolean;
  username: string | null;
  text: string;
  channelMessageId: number | null;
  postedToChannel: boolean;
  status: 'published' | 'failed';
  error: string | null;
  createdAt: string;
}

export interface AdminReview extends ReviewDto {
  buyerTelegramId: number;
  buyerUsername: string | null;
  buyerFirstName: string | null;
  buyerLastName: string | null;
  orderStatus: string;
  orderCreatedAt: string | null;
}

export interface ReviewCreateResponse {
  review: ReviewDto;
  published: boolean;
  message: string;
  channelUrl: string;
}

export interface Stats {
  revenueRub: number;
  revenueStars: number;
  revenueStarsRubEquivalent: number;
  salesCount: number;
  uniqueBuyers: number;
  pendingOrders: number;
  availableProducts: number;
  ordersTotal: number;
  viewsTotal: number;
  conversionPercent: number;
  averageCheckRub: number;
  averageCheckBase: number;
  salesByDay: Array<{ date: string; label: string; count: number; rub: number }>;
  topBySales: Array<{ id: number; title: string; salesCount: number; viewsCount: number; priceRub: number | null; priceStars: number | null }>;
  topByViews: Array<{ id: number; title: string; salesCount: number; viewsCount: number; priceRub: number | null; priceStars: number | null }>;
  reviews: { total: number; published: number; failed: number };
  generatedAt: string;
}

export type GroupMoney = { count: number; rub: number; stars: number };

export interface PaymentsSummary {
  methods: Array<{
    method: PaymentMethod;
    label: string;
    pending: GroupMoney;
    statuses: Record<OrderStatus, GroupMoney>;
    total: GroupMoney;
  }>;
  pendingOrders: AdminOrder[];
}

export interface AdminSettings extends Shop {
  sellerContact: string;
  sellerContactSecondary: string;
  supportContact: string;
  reviewChannelId: string;
}

export interface ChannelCheck {
  ok: boolean;
  channelId: string | null;
  title: string | null;
  isAdmin: boolean;
  message: string;
}

export interface DevStatus {
  enabled: boolean;
  admins: string[];
  buyerId: number;
}

export type AdminSection = 'moderation' | 'orders' | 'payments' | 'stats' | 'products' | 'reviews' | 'settings';

export type Route =
  | { name: 'product'; productId: number }
  | { name: 'order'; orderId: number }
  | { name: 'favorites' }
  | { name: 'help' }
  | { name: 'review'; orderId: number }
  | { name: 'product-form'; productId?: number }
  | { name: 'admin'; section?: AdminSection; focusProductId?: number };

export type Tab = 'home' | 'search' | 'purchases' | 'profile';

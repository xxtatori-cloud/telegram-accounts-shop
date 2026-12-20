export interface UserRow {
  telegram_id: number;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  language_code: string | null;
  photo_url: string | null;
  created_at: string;
  last_seen_at: string;
}

export interface ProductRow {
  id: number;
  title: string;
  description: string;
  extra_info: string | null;
  search_text: string;
  image_path: string;
  price_rub: number | null;
  price_stars: number | null;
  payment_methods: string;
  card_number: string | null;
  stock: number;
  is_available: number;
  is_published: number;
  is_deleted: number;
  has_premium: number;
  has_spam_block: number;
  account_type: 'new' | 'old';
  country: string;
  reg_year: number;
  views_count: number;
  sales_count: number;
  created_by: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface OrderRow {
  id: number;
  user_id: number;
  product_id: number;
  product_title_snapshot: string;
  price_rub_snapshot: number | null;
  price_stars_snapshot: number | null;
  payment_method: 'stars' | 'card';
  status: 'pending' | 'confirmed' | 'rejected' | 'cancelled';
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
  confirmed_by: number | null;
  rejected_at: string | null;
  rejected_by: number | null;
  review_left: number;
  review_id: number | null;
  admin_message_id: number | null;
  note: string | null;
}

export interface ReviewRow {
  id: number;
  order_id: number;
  user_id: number;
  product_id: number;
  product_title_snapshot: string;
  is_anonymous: number;
  username_snapshot: string | null;
  text: string;
  channel_message_id: number | null;
  posted_to_channel: number;
  status: 'published' | 'failed';
  error: string | null;
  created_at: string;
}

export interface OrderWithBuyerRow extends OrderRow {
  buyer_username: string | null;
  buyer_first_name: string | null;
  buyer_last_name: string | null;
  buyer_photo_url: string | null;
  buyer_created_at: string;
  product_image_path: string | null;
  product_title_current: string | null;
  product_is_deleted: number | null;
  product_deleted_at: string | null;
}

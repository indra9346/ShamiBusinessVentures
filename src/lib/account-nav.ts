import { Bell, FileText, Heart, LayoutDashboard, MapPin, MessageCircle, Package, PlayCircle, Settings, Star, Truck, User } from "lucide-react";

export const accountNav = [
  { label: "Dashboard", to: "/account", icon: LayoutDashboard },
  { label: "My Profile", to: "/account/profile", icon: User },
  { label: "My Orders", to: "/account/orders", icon: Package },
  { label: "Track Orders", to: "/account/track", icon: Truck },
  { label: "Chat with us", to: "/account/chat", icon: MessageCircle },
  { label: "How to order", to: "/account/how-to-order", icon: PlayCircle },
  { label: "Wishlist", to: "/account/wishlist", icon: Heart },
  { label: "Saved Addresses", to: "/account/addresses", icon: MapPin },
  { label: "Reviews & Ratings", to: "/account/reviews", icon: Star },
  { label: "Notifications", to: "/account/notifications", icon: Bell },
  { label: "Invoices", to: "/account/invoices", icon: FileText },
  { label: "Account Settings", to: "/account/settings", icon: Settings },
];

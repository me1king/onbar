import { Button } from "@/components/ui/button";
import { Shield, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useSettings } from "@/lib/useSettings";
import { ElfIllustration } from "@/components/christmas/ChristmasAnimations";
import { isChristmasMomentEnabled } from "@/lib/christmasMode";

export default function EmptyCart() {
  const { settings } = useSettings();
  const showChristmasElf = isChristmasMomentEnabled(settings.christmas_mode, 'emptyCartElf');
  return (
    <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-32">
      <div className="max-w-2xl mx-auto text-center">
        <div className="mb-8">
          {showChristmasElf
            ? <ElfIllustration className="christmas-elf-shrug mx-auto mb-4 h-28 w-24" />
            : <ShoppingBag className="h-24 w-24 text-muted-foreground mx-auto mb-4" />}
          <h1 className="text-3xl font-bold text-foreground mb-4">
            Your cart is empty
          </h1>
          <p className="text-muted-foreground text-lg">
            {showChristmasElf
              ? "The elf's sack is empty. Let's fill this up."
              : "Looks like you haven't added anything to your cart yet."}
          </p>
        </div>

        <div className="space-y-4">
          <Button
            asChild
            size="lg"
            className="bg-primary text-white hover:bg-primary/90 rounded-2xl h-16 font-black uppercase tracking-widest text-[10px] shadow-2xl shadow-primary/20 active:scale-95 transition-all"
          >
            <Link href="/">Continue Shopping</Link>
          </Button>

          <div className="flex items-center justify-center gap-6 text-sm text-muted-foreground">
          <div className="flex items-center gap-2">
              <Shield className="h-4 w-4" />
              Secure checkout
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

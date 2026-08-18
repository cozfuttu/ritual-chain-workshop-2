"use client";

import { useAccount, useBalance, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { Badge, Button } from "@/components/ui";
import { shortenAddress, formatRitual } from "@/lib/format";
import { ritualChain } from "@/config/wagmi";

export function WalletConnect() {
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const { data: balance } = useBalance({ address });

  if (!isConnected) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {connectors.map((connector) => (
          <Button
            key={connector.uid}
            onClick={() => connect({ connector })}
            disabled={isPending}
          >
            Connect {connector.name}
          </Button>
        ))}
      </div>
    );
  }

  const wrongChain = chainId !== ritualChain.id;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {wrongChain ? (
        <Button variant="secondary" onClick={() => switchChain({ chainId: ritualChain.id })}>
          Switch to Ritual Chain
        </Button>
      ) : (
        <Badge tone="green">{formatRitual(balance?.value)}</Badge>
      )}
      <Badge tone="zinc">{shortenAddress(address)}</Badge>
      <Button variant="ghost" onClick={() => disconnect()}>
        Disconnect
      </Button>
    </div>
  );
}

#!/usr/bin/env bash
# Creates one small Azure VM running NDR Rescue with HTTPS. Run it in Azure Cloud Shell (Bash):
#   curl -fsSL https://raw.githubusercontent.com/Sinna19/ndr-rescue/main/deploy/azure.sh -o azure.sh && bash azure.sh
# To remove everything later:  az group delete --name ndr-rescue
set -euo pipefail
GROUP=ndr-rescue
REPO=https://github.com/Sinna19/ndr-rescue
SIZES="Standard_B2ats_v2 Standard_B1s"   # both are in Azure's free 12-month offer

read -rsp "Groq API key (hidden): " GROQ_API_KEY </dev/tty; echo
read -rsp "Password for the ops console (Enter for none): " CONSOLE_PASSWORD </dev/tty; echo
case "$GROQ_API_KEY$CONSOLE_PASSWORD" in *[!A-Za-z0-9_.-]*) echo "Use only letters, digits, and _ . -"; exit 1;; esac
[ -n "$GROQ_API_KEY" ] || { echo "The Groq key is empty."; exit 1; }

if [ "$(az group exists --name $GROUP)" = true ]; then
  echo "A resource group called '$GROUP' already exists. Delete it first: az group delete --name $GROUP"; exit 1
fi

# Student subscriptions allow only a few regions, and the list differs per student.
ALLOWED=$(az policy assignment list --disable-scope-strict-match --query "[].parameters.listOfAllowedLocations.value[]" -o tsv 2>/dev/null || true)
REGIONS=${ALLOWED:-"centralindia southindia southeastasia uaenorth westeurope"}
NAME="ndr-rescue-$RANDOM$RANDOM"
made=""
for region in $REGIONS; do
  az group create --name $GROUP --location "$region" -o none 2>/dev/null || continue
  for size in $SIZES; do
    echo "Trying $size in $region ..."
    if az vm create --resource-group $GROUP --name ndr-rescue --location "$region" --size "$size" --image Ubuntu2404 \
        --admin-username azureuser --generate-ssh-keys --public-ip-sku Standard --public-ip-address-dns-name "$NAME" \
        --os-disk-size-gb 64 --storage-sku Premium_LRS -o none 2>azure-error.log; then made=1; break 2; fi
  done
  # Only this script's own half-made group is removed: we checked above that it did not exist.
  az group delete --name $GROUP --yes -o none
done
[ -n "$made" ] || { echo "Azure refused every region. Last error:"; cat azure-error.log; exit 1; }

az vm open-port --resource-group $GROUP --name ndr-rescue --port 80,443 -o none
HOST=$(az vm show -d --resource-group $GROUP --name ndr-rescue --query fqdns -o tsv)

echo "Server ready. Installing the app ..."
SSH="ssh -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 azureuser@$HOST"
for _ in $(seq 20); do $SSH true 2>/dev/null && break; sleep 6; done
$SSH "sudo git clone -q $REPO /opt/ndr-rescue"
# The secrets go over SSH's stdin, so they never appear in a command line or in Azure's settings.
printf 'GROQ_API_KEY=%s\nCONSOLE_PASSWORD=%s\n' "$GROQ_API_KEY" "$CONSOLE_PASSWORD" | $SSH "sudo bash /opt/ndr-rescue/deploy/setup.sh $HOST"

for _ in $(seq 20); do curl -fsS "https://$HOST/healthz" 2>/dev/null && { echo; echo "Live: https://$HOST"; exit 0; }; sleep 6; done
echo "Installed, but https://$HOST/healthz does not answer yet. Look at the log: $SSH sudo journalctl -u ndr-rescue -u caddy -n 50"; exit 1

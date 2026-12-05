using System;
using System.IO;
using Newtonsoft.Json;

namespace Oxide.Plugins
{
    [Info("TripleArmActivity", "Triple Arm", "1.0.0")]
    [Description("Exports a local activity log for Triple Arm")]
    public class TripleArmActivity : RustPlugin
    {
        private string logPath;

        private void Init()
        {
            logPath = Path.Combine(InterfacePath(), "triple-arm-activity.jsonl");
        }

        private string InterfacePath()
        {
            return Oxide.Core.Interface.Oxide.DataDirectory;
        }

        private void Write(BasePlayer player, string kind, string killer = null, string weapon = null, string detail = null)
        {
            if (player == null || player.IsNpc || player.UserIDString.Length != 17) return;
            var line = JsonConvert.SerializeObject(new
            {
                id = Guid.NewGuid().ToString("D"),
                at = DateTime.UtcNow.ToString("O"),
                server = ConVar.Server.hostname,
                type = kind,
                steamId = player.UserIDString,
                name = player.displayName,
                killer,
                weapon,
                detail
            });
            try { File.AppendAllText(logPath, line + Environment.NewLine); }
            catch (IOException ex) { PrintError("Unable to append activity log: " + ex.GetType().Name); }
        }

        private void OnPlayerConnected(BasePlayer player) => Write(player, "JOIN");
        private void OnPlayerDisconnected(BasePlayer player, string reason) => Write(player, "LEAVE");
        private void OnPlayerRespawned(BasePlayer player) => Write(player, "RESPAWN");

        private void OnEntityDeath(BaseCombatEntity entity, HitInfo info)
        {
            var victim = entity as BasePlayer;
            if (victim == null) return;
            var attacker = info?.InitiatorPlayer;
            var killer = attacker != null && !attacker.IsNpc && attacker.userID != victim.userID ? attacker.UserIDString : null;
            Write(victim, "DEATH", killer, info?.WeaponPrefab?.ShortPrefabName, info?.damageTypes.GetMajorityDamageType().ToString());
        }
    }
}

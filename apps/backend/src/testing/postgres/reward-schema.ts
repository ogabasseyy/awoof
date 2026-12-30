import { rewardSchema } from '../../services/rewards/schema.js';
import { withTestClient } from './test-database.js';

export async function installRewardFixtures() {
    await withTestClient(async (client) => {
        if ((await client.query("SELECT to_regclass('reward_test_pools') AS existing")).rows[0].existing)
            return;
        await client.query(rewardSchema);
    });
}

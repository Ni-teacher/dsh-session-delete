# dsh-session-delete

**鐪熸鐨勩€屽垹闄や細璇濄€嶁€斺€擠SH 瀹樻柟鍙湁褰掓。锛岃繖涓彃浠惰ˉ涓婂彟涓€鍗娿€?*

A real *delete session* action for DeepSeek Harness. The stock sidebar can archive a Session but never delete it; this plugin adds one row to the session `鈰痐 menu that moves the session files into a trash backup and scrubs the workspace registry.

---

## 涓轰粈涔堥渶瑕佸畠

瀹樻柟瀹㈡埛绔枃妗ｅ啓寰楀緢娓呮锛?
> **娌℃湁 Session 鍒犻櫎**锛氫細璇濆彲浠ュ綊妗ｄ絾缁濅笉浼氳鍒犻櫎锛涘凡褰掓。鐨勮閫氳繃銆屽凡褰掓。浼氳瘽銆嶈鍥剧瓫閫変笌鎼滅储缁撴灉涓殑鍙栨秷褰掓。鎿嶄綔鍘熶綅鎭㈠锛屽垹闄?Workspace 娉ㄥ唽璁板綍涓嶄細鍒犻櫎 Session銆?
褰掓。鍙槸鎶?id 鍐欒繘 `archivedSessionIds`锛?*鏂囦欢浠嶇劧鏄庢枃韬哄湪 `~/.dsh/sessions/`**锛屼换浣曞悓姝ュ伐鍏烽兘浼氭妸瀹冨甫璧般€傛兂鐪熺殑璁╀竴娈靛璇濈寮€纾佺洏锛屽彧鑳芥墜宸ュ垹鐩綍鈥斺€旇繖涓彃浠舵妸杩欎欢浜嬪仛鎴愪竴娆＄偣鍑汇€?
## 瀹冨仛浠€涔?
渚ф爮浠讳竴浼氳瘽琛?鈫?鎮仠 鈫?`鈰痐 鈫?**鍒犻櫎浼氳瘽鈥?*锛堟帓鍦?缃《/閲嶅懡鍚?鍒嗗弶/褰掓。/澶嶅埗ID 涔嬪悗锛?
1. 纭妗嗘樉绀烘爣棰樹笌鍗犵敤澶у皬
2. **鍙惉涓嶅垹**锛歚$DSH_HOME/sessions/<宸ヤ綔鍖?/<session-id>/` 涓?`storages/session_projcache/sessions/<session-id>.json` 涓€璧风Щ鍒?   `$DSH_HOME/session-trash/<鏃堕棿鎴?_<session-id>/`锛屽苟鍐欎竴浠?`manifest.json` 璁板綍鎼簡浠€涔堛€佷粠鍝惉鐨?3. 浠?`storages/workspace.json` 鎶规帀杩欎釜 id锛歚global.archivedSessionIds`銆乣global.pinnedSessionIds`銆乣tables.workspaces.*.sessionIds`
4. 鍒锋柊渚ф爮锛岃娑堝け

**鎭㈠**锛氭妸 trash 閲岀殑浼氳瘽鐩綍鎼洖 `~/.dsh/sessions/<宸ヤ綔鍖?/`锛屾妸 `_projcache` 閲岀殑 json 鎼洖 `storages/session_projcache/sessions/`锛岄噸鍚?DSH銆?
## 瀹夎

**浠?Release 鐨?tgz锛堟棤闇€ npm銆佹棤闇€鏋勫缓锛?*

```powershell
dsh plugin --profile desktop add https://github.com/Ni-teacher/dsh-session-delete/releases/latest/download/dsh-session-delete-0.2.0.tgz
```

**浠庢湰鍦板寘**

```powershell
dsh plugin --profile desktop add C:\path\to\dsh-session-delete-0.2.0.tgz
```

瑁呭畬**瀹屽叏閫€鍑?DSH 鍐嶆墦寮€**锛堝惈鎵樼洏锛夛紝鑿滃崟椤规墠浼氬嚭鐜般€?
瑕佹眰锛欴SH 鈮?0.2.1-rc.1锛圵indows / macOS / Linux锛夈€?
## 瀹夊叏杈圭晫

- 鍙Е纰颁笁涓矾寰勶細`sessions/`銆乣storages/session_projcache/`銆乣storages/workspace.json`
- **鍙?`rename`锛屼粠涓?`unlink`**锛氫换浣曚竴娆″垹闄ら兘鍙互浠?`session-trash` 鎵嬪伐鎭㈠
- 涓嶈仈缃戙€佷笉鎵ц瀛愯繘绋嬨€佷笉璇诲伐浣滃尯鏂囦欢
- HTTP 璺敱浠呮帴鍙?*鍚屾簮 POST**锛坄sec-fetch-site: cross-site` 鐩存帴 403锛夛紝sessionId 璧版牸寮忕櫧鍚嶅崟
- 娉ㄥ唽琛ㄥ啓鍥炰负銆屼复鏃舵枃浠?+ rename銆嶏紝涓嶄細鍐欏嚭鍗婁釜 JSON
- 瀹夸富鍐呴儴鏍煎紡鍙樺寲鏃堕檷绾э細`workspace.json` 鐨?`unit.version` 涓嶆槸 2 鏃跺彧鍒犵洰褰曘€佷笉鍔ㄦ敞鍐岃〃

## 宸茬煡闄愬埗

- 鍒犻櫎**姝ｅ湪杩愯**鐨勪細璇濅細璁╁畠鍦ㄥ啓鍏ヤ腑閫斿け鍘讳簨浠舵祦锛岃鍏堝仠浼氳瘽
- `session-trash` 閲岀殑澶囦唤鏄槑鏂囷紝瑕佸交搴曟竻骞插噣闇€瑕佸啀娓呬竴娆?- 涓庡畼鏂广€屽綊妗ｃ€嶈涔変笉鍚岋細褰掓。鍙挙閿€涓旀枃浠朵粛鍦紝鍒犻櫎鏄妸鏂囦欢鎼蛋
- 涓婃父灏嗘潵鑻ユ彁渚涘師鐢熷垹闄?API锛屾湰鎻掍欢鐨勮彍鍗曢」浼氳嚜鍔ㄩ殣钘忥紙feature-detect锛?
## 寮€鍙?
```powershell
# 涓绘満渚ц矾鐢辫嚜娴嬶紙鐢ㄥ亣 $DSH_HOME 璺戝叏娴佺▼锛? 椤规柇瑷€锛?$env:DSH_DESKTOP_NODE_EXECUTABLE = 'C:\...\DeepSeek Harness.exe'
& '...\runtime\bin\node.cmd' test/route-selftest.mjs
```

缁撴瀯锛?
```
lib/index.js   鈥?Cordis 鎻掍欢锛氭敞鍐?/dsh-session-delete/{inspect,delete}
lib/client.js  鈥?瀹㈡埛绔細鍚?sidebar.workspaces.session.menu.item 娉ㄥ唽鑿滃崟琛?cordis.patch.yml 鈥?bundle patch锛歩nsert 涓€琛?session-delete
test/route-selftest.mjs 鈥?鏃犱緷璧栬嚜娴?```

## License

MIT

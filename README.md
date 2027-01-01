# UserScript for TamperMonkey that adds 'Download' button under the player

Install [Tampermonkey](https://www.tampermonkey.net/) extension first. Than clin on 'Raw' button in GitHub - The extension will catch the script file and suggest to install the userscript.

# Access token

The script needs your own KinoPub API access token. On the first run it shows a 'Set access token' button instead of the download menus. Click it and paste the token. Tampermonkey stores the token outside the script, so it survives updates. The button comes back if the API rejects the token.

You can get a token with `activation.py` (call `run_activation()` in `main()`).

# JDownloader2

If you use this download manager, the script gives you a `.crawljob` file for bulk downloading of the whole season or the whole TV Show.
More details here: https://support.jdownloader.org/Knowledgebase/Article/View/folder-watch-basic-usage/23

# How it looks like

<img width="476" alt="image" src="https://user-images.githubusercontent.com/13031058/230655290-c190d679-4517-43e9-800f-66d29f3f8ea1.png">

<img width="267" alt="image" src="https://user-images.githubusercontent.com/13031058/230655322-edd27757-7787-47ce-ada9-6996753b85e3.png">
